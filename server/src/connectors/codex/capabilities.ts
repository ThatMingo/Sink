// What the composer offers for Codex: models, effort levels, skills, permission modes.
import {
  type HarnessCapabilitiesCache,
  type HarnessModelOption,
  type HarnessSlashCommand,
  DEFAULT_HARNESS_COLORS,
  PROVIDER_TYPE_LABELS,
  SIGN_IN_PROVIDER,
  signInModelId,
  signInModelName,
} from '@sink/shared';
import {
  firstProviderModel,
  providerModelId,
  providerName,
  providersOf,
  savedDefaultModel,
} from '../harness-providers.js';
import type { LiteLLMRuntimeConfig } from '../types.js';
import {
  buildCodexPermissionModeGroups,
  DEFAULT_CODEX_EFFORT_LEVELS,
  mapEffortLabel,
} from './types.js';
import type { CodexNativeModel } from './native-models.js';
import type { CodexRuntime } from './runtime.js';
import { codexTickedEffort } from './abilities.js';

export function createCodexCapabilities(codex: CodexRuntime): CodexCapabilities {
  /** The models of Codex's own sign-in while it is in use, best first: by Codex's own priority, as its picker does. */
  function signInModels(litellmConfig: LiteLLMRuntimeConfig): CodexNativeModel[] {
    if (!litellmConfig.signIns?.includes('codex')) return [];
    const priority = (m: CodexNativeModel) =>
      typeof m.priority === 'number' ? m.priority : Number.MAX_SAFE_INTEGER;
    return codex.nativeModels
      .filter((m) => typeof m.slug === 'string' && m.visibility === 'list')
      .sort((a, b) => priority(a) - priority(b));
  }

  /**
   * The model of a chat for which none was chosen: the default saved in Settings → Models while it is on offer, else the
   * own sign-in's (Codex's own default, its first), else the first of a provider that works.
   */
  function resolveDefaultCodexModel(litellmConfig: LiteLLMRuntimeConfig): string | null {
    const own = signInModels(litellmConfig).map((m) => signInModelId(m.slug));
    const saved = savedDefaultModel(
      litellmConfig,
      litellmConfig.defaultCodexModel,
      'openai',
      'codex',
    );
    if (saved && (!signInModelName(saved) || own.includes(saved))) return saved;
    return own[0] ?? firstProviderModel(litellmConfig.providers, 'openai', true) ?? null;
  }

  function buildCapabilitiesSnapshot(
    litellmConfig: LiteLLMRuntimeConfig,
  ): HarnessCapabilitiesCache {
    const models: HarnessModelOption[] = [];
    const seenIds = new Set<string>();
    const resolvedDefault = resolveDefaultCodexModel(litellmConfig);

    // Settings → Providers (going public, step 7b): each provider's OpenAI-compatible models as their own group, named
    // `<provider>/<model>`. A provider that can't be reached keeps its last list, saying so; one whose check found no
    // Responses API says that Codex needs it (PROVIDERS.md "Models").
    for (const p of providersOf(litellmConfig.providers, 'openai')) {
      for (const m of p.models.openai ?? []) {
        const id = providerModelId(p, m.name);
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const note = p.offline
          ? `${p.name} is offline`
          : p.responsesApi === false
            ? `${p.name} didn't offer the Responses API that Codex needs${p.responsesApiAnswer ? `: ${p.responsesApiAnswer}` : ''}`
            : undefined;
        models.push({
          id,
          label: m.name,
          provider: providerName(p),
          group: `${p.name} · ${PROVIDER_TYPE_LABELS[p.type]}`,
          ...(note ? { description: note } : {}),
          ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
          // Settings → Models: the ticked levels by Codex's names (local-model recovery, plan PR 4).
          ...codexTickedEffort(m),
          ...(id === resolvedDefault ? { isDefault: true } : {}),
        });
      }
    }

    // Codex's own sign-in (going public, step 9): its models as one more group, named after Codex, while **Use own
    // sign-in** is On and signed in. They run on Codex's own `openai` provider with the ChatGPT login.
    for (const m of signInModels(litellmConfig)) {
      const id = signInModelId(m.slug);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const levels = (m.supported_reasoning_levels ?? []).map((e) => ({
        id: e.effort,
        label: mapEffortLabel(e.effort),
        description: e.description,
        raw: e,
      }));
      models.push({
        id,
        label: m.display_name || m.slug,
        provider: SIGN_IN_PROVIDER,
        group: DEFAULT_HARNESS_COLORS.codex.displayName,
        ...(typeof m.description === 'string' ? { description: m.description } : {}),
        ...(m.context_window ? { contextWindow: m.context_window } : {}),
        supportsEffort: levels.length > 0,
        effortLevels: levels,
        defaultEffort: levels.length > 0 ? m.default_reasoning_level || 'medium' : undefined,
      });
    }

    // No fall-back to Codex's own catalogue: it holds every model asked for since Sink started (to reopen old chats),
    // so the choices and the default for a new chat come only from today's lists of chat models above (review B fifth
    // re-check, 48 and 49).

    const slashCommands: HarnessSlashCommand[] = [];
    const seenSkills = new Set<string>();
    for (const skill of codex.cachedSkills) {
      if (!skill.enabled || !skill.name || seenSkills.has(skill.name)) continue;
      seenSkills.add(skill.name);
      slashCommands.push({
        name: skill.name,
        description: skill.shortDescription || skill.description || undefined,
        source: 'skill',
        raw: skill,
      });
    }

    const anyModelSupportsEffort = models.some((m) => m.supportsEffort);

    return {
      harnessId: 'codex',
      updatedAt: codex.capabilitiesUpdatedAt,
      models,
      defaultModel: resolvedDefault,
      effortLevels: anyModelSupportsEffort ? DEFAULT_CODEX_EFFORT_LEVELS : [],
      defaultEffort: anyModelSupportsEffort ? 'medium' : null,
      slashCommands,
      approvalModes: ['ask', 'auto'],
      permissionModeGroups: buildCodexPermissionModeGroups(codex.sandboxStarts),
      extraControls: [],
      supportsSteer: true,
      supportsNativeQueue: false,
      supportsEditMessage: false,
      supportsRetryTurn: false,
      supportsAttachments: true,
      supportedAttachmentTypes: ['image', 'text', 'file'],
      supportsContextUsage: true,
    };
  }

  return { buildCapabilitiesSnapshot, resolveDefaultCodexModel };
}

export interface CodexCapabilities {
  buildCapabilitiesSnapshot(litellmConfig: LiteLLMRuntimeConfig): HarnessCapabilitiesCache;
  resolveDefaultCodexModel(litellmConfig: LiteLLMRuntimeConfig): string | null;
}
