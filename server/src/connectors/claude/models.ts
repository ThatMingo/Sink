// Which models and settings Claude Code gets: Settings → Providers' models, its own sign-in, limits, effort, permission
// modes, capabilities.
import {
  type ApprovalMode,
  CLAUDE_MODEL_ROLES,
  type ClaudeModelRole,
  type HarnessCapabilitiesCache,
  type HarnessExtraControl,
  type HarnessModelOption,
  type ModelLimits,
  PROVIDER_TYPE_LABELS,
  providerModelPickerId,
  SIGN_IN_PROVIDER,
  signInModelId,
  signInModelName,
} from '@sink/shared';

/**
 * Where a chat's model goes: a Settings → Providers provider, or Claude Code's own sign-in (step 9). `name` is what
 * Claude Code is told to ask for: a provider's model by its picker name (`sink-<id>/<model>`), which no other model can
 * have, so the gateway never mistakes one for another (review M3, finding 10); a sign-in model by Claude Code's own
 * name. `model` is the provider's own name, which the gateway sends on.
 */
export type ClaudeModelRoute =
  | { provider: HarnessProvider; model: string; name: string; prefix: string }
  | { signIn: true; model: string; name: string; prefix: string };

/**
 * The provider of a chat's model (going public, step 8): a Settings → Providers model (`sink-<id>/<model>`) goes to
 * its Anthropic-format provider, with the model's own name; a sign-in model (`sink-signin/<model>`, step 9) goes to
 * Claude Code's own login. Any other name was chosen before LiteLLM became a provider (step 10) and is refused.
 */
export function claudeModelRoute(
  model: string | null | undefined,
  litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns'>,
): ClaudeModelRoute {
  const id = (model ?? '').trim();
  if (!id) throw noModelChosen('Claude Code', 'anthropic', true, litellm.providers);
  const own = signInModelName(id);
  if (own !== null) {
    if (!litellm.signIns?.includes('claude')) {
      throw new Error(
        "Claude Code's own sign-in is off or signed out (Settings → Harnesses). Choose another model for this chat, or log in again.",
      );
    }
    return { signIn: true, model: own, name: own, prefix: `${SIGN_IN_PROVIDER}/` };
  }
  const found = providerOfModel(litellm, 'anthropic', id);
  if (!found) throw oldModelNameError(id);
  if (found === 'gone') {
    throw goneProviderError(id);
  }
  return {
    ...found,
    name: providerModelId(found.provider, found.model),
    prefix: `${providerName(found.provider)}/`,
  };
}
/**
 * The picker name of the model that answered, for the line under the reply (M3). The name Claude Code asked for is
 * exact: each provider's model has its own (`ClaudeModelRoute.name`). A name a provider answered with is that
 * provider's model when exactly one place could have answered it. When two providers could have, or Claude Code's own
 * login could have answered the same name too (a provider's model named like Claude's own, such as a LiteLLM
 * `claude-…` model, while a role is on the sign-in), the reply only gives the model's name, never a guess at where it
 * went (review M3, finding 10). A server may also answer with a name no provider has (`qwen4-35b.gguf` for `qwen`): then
 * the model Claude Code asked for says which provider it was. Not for a name like Claude's own: within one message a role
 * on the sign-in can answer too.
 */
export function claudeModelUsed(
  proc: Pick<SessionProcess, 'modelPrefix' | 'anthropicRoutes' | 'anthropicLogin'> &
    Partial<Pick<SessionProcess, 'askedModel'>>,
  model: string,
): string {
  const routes = proc.anthropicRoutes;
  const asked = routes[model];
  if (asked) return providerModelPickerId(asked.providerId, asked.model);
  const answered = Object.values(routes).filter((r) => r.model === model);
  const providers = new Set(answered.map((r) => r.providerId));
  if (providers.size > 1 || (providers.size === 1 && proc.anthropicLogin && /^claude/i.test(model)))
    return model;
  if (providers.size === 1) return providerModelPickerId(answered[0].providerId, model);
  const askedFor = proc.askedModel ? routes[proc.askedModel] : undefined;
  if (askedFor && !(proc.anthropicLogin && /^claude/i.test(model)))
    return providerModelPickerId(askedFor.providerId, model);
  return proc.anthropicLogin ? signInModelId(model) : proc.modelPrefix + model;
}

/**
 * The picker name of the model a subagent runs on. `asked` is the name Claude Code asks for, which it says when a
 * background subagent starts or another one ends: exact. Until then a message of the subagent's names what answered
 * it, which can be a server's own name (`qwen4-35b.gguf`). Null when that doesn't tell the model: never a guess.
 */
export function claudeSubagentModel(
  proc: Pick<SessionProcess, 'modelPrefix' | 'anthropicRoutes' | 'anthropicLogin'>,
  name: { asked: string } | { answered: string },
): string | null {
  const { modelPrefix, anthropicRoutes, anthropicLogin } = proc;
  const exact = { modelPrefix, anthropicRoutes, anthropicLogin };
  if ('asked' in name) return claudeModelUsed(exact, name.asked);
  const model = name.answered;
  const routes = Object.values(anthropicRoutes);
  const known = model in anthropicRoutes || routes.some((r) => r.model === model);
  if (known || !routes.length) return claudeModelUsed(exact, model);
  if (anthropicLogin && /^claude/i.test(model)) return signInModelId(model);
  // Every name leads to one and the same model: that one answered, whatever it calls itself.
  const all = new Set(routes.map((r) => providerModelPickerId(r.providerId, r.model)));
  return all.size === 1 ? [...all][0] : null;
}

/**
 * Whose tokens a model's calls used (the Usage Panel), by the same rules as `claudeModelUsed`: the provider the gateway
 * sends that name to, or Claude Code's own login for a name no provider has. Null when it can't be told (two places
 * could have answered it), or when no one could have (the gateway refuses it): never a guess.
 */
export function claudeTokenSource(
  proc: Pick<SessionProcess, 'anthropicRoutes' | 'anthropicLogin'>,
  model: string,
): TokenSourceRef | null {
  const routes = proc.anthropicRoutes;
  const asked = routes[model];
  if (asked) return { kind: 'provider', providerId: asked.providerId };
  const providers = new Set(
    Object.values(routes)
      .filter((r) => r.model === model)
      .map((r) => r.providerId),
  );
  if (providers.size > 1 || (providers.size === 1 && proc.anthropicLogin && /^claude/i.test(model)))
    return null;
  if (providers.size === 1) return { kind: 'provider', providerId: [...providers][0] };
  return proc.anthropicLogin ? { kind: 'sign-in' } : null;
}
import {
  CLAUDE_EFFORT_LEVELS,
  type ClaudePermissionMode,
  filterClaudeSlashCommands,
  mapSdkModelsToOptions,
} from '../claude-utils.js';
import {
  firstProviderModel,
  modelsIn,
  noModelChosen,
  goneProviderError,
  oldModelNameError,
  providerModelId,
  providerName,
  providerOfModel,
  providersOf,
} from '../harness-providers.js';
import type { GatewayGrant, GatewayModelRoute, ModelGateway } from '../../model-gateway.js';
import type { HarnessProvider, LiteLLMRuntimeConfig, TokenSourceRef } from '../types.js';
import {
  type AppliedClaudeModelLimits,
  buildClaudeSubprocessEnv,
  type SessionProcess,
  CLAUDE_AUTO_NEEDS_SIGN_IN,
  CLAUDE_PERMISSION_MODE_GROUPS,
  type ClaudeAutoSupport,
  VALID_EXTRA_PERMISSION_MODES,
} from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import type { ClaudeSdkModelInfo } from './sdk-types.js';

/** The roles as an error message names them; Settings → Models has the same names. */
const ROLE_WORDS: Record<ClaudeModelRole, string> = {
  opus: 'the Opus role',
  sonnet: 'the Sonnet role',
  haiku: 'the Haiku role',
  subagent: 'the Subagent role',
};

export function createClaudeModels(claude: ClaudeRuntime): ClaudeModels {
  function toPositiveInt(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const n = Math.floor(value);
    return n > 0 ? n : undefined;
  }

  /**
   * The model of a chat that has none chosen: the first model of the first Anthropic-format provider that answered,
   * else the first model of Claude Code's own sign-in, as the picker lists them.
   */
  function resolveDefaultClaudeModel(
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns'>,
  ): string | null {
    // The own sign-in's first model is Claude Code's own default.
    const own = litellm.signIns?.includes('claude') ? claude.signInModels[0]?.value : undefined;
    return own ? signInModelId(own) : (firstProviderModel(litellm.providers, 'anthropic') ?? null);
  }

  /** A provider's model: the numbers typed in Settings → Models, otherwise what the provider reports. */
  function providerLimits(route: {
    provider: HarnessProvider;
    model: string;
  }): AppliedClaudeModelLimits {
    const m = route.provider.models.anthropic?.find((x) => x.name === route.model);
    return {
      resolvedModelId: route.model,
      contextWindow: toPositiveInt(m?.contextWindow),
      maxOutputTokens: toPositiveInt(m?.maxOutputTokens),
      autoCompactWindow: toPositiveInt(m?.autoCompactWindow),
    };
  }

  /**
   * What one role points at (Settings → Models, M3): a provider's model while that provider lists it, or one of Claude
   * Code's own sign-in models while its sign-in is On and signed in. Anything else counts as unset.
   */
  function roleTarget(
    id: string | undefined,
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns'>,
  ): RoleTarget | null {
    const v = id?.trim();
    if (!v) return null;
    const own = signInModelName(v);
    if (own !== null) return litellm.signIns?.includes('claude') ? { signIn: own } : null;
    const found = providerOfModel(litellm, 'anthropic', v);
    if (!found || found === 'gone') return null;
    if (!modelsIn(found.provider, 'anthropic').some((m) => m.name === found.model)) return null;
    return { provider: found.provider, model: found.model };
  }

  function roleTargets(
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): Record<ClaudeModelRole, RoleTarget | null> {
    return Object.fromEntries(
      CLAUDE_MODEL_ROLES.map((role) => [role, roleTarget(litellm.claudeRoles?.[role], litellm)]),
    ) as Record<ClaudeModelRole, RoleTarget | null>;
  }

  function buildLimitsSignature(limits: AppliedClaudeModelLimits): string {
    return JSON.stringify({
      contextWindow: limits.contextWindow ?? null,
      maxOutputTokens: limits.maxOutputTokens ?? null,
      autoCompactWindow: limits.autoCompactWindow ?? null,
    });
  }

  async function buildClaudeEnv(
    litellm: LiteLLMRuntimeConfig,
    activeModel: string | null | undefined,
    dataDirOverride?: string,
  ): Promise<ClaudeEnv> {
    const harnessesBin = await claude.resolveHarnessesBinDir(dataDirOverride);
    const route = claudeModelRoute(activeModel, litellm);
    const roles = roleTargets(litellm);
    if ('signIn' in route) return signInEnv(roles, harnessesBin, litellm);
    return providerEnv(route, roles, harnessesBin, litellm);
  }

  /** A role's model among the gateway's routes. One model can have several uses: an error names them all. */
  function addRoleRoute(
    routes: Record<string, GatewayModelRoute>,
    name: string,
    target: { provider: HarnessProvider; model: string },
    role: ClaudeModelRole,
  ): void {
    routes[name] = {
      providerId: target.provider.id,
      model: target.model,
      usedFor: [...(routes[name]?.usedFor ?? []), ROLE_WORDS[role]],
    };
  }

  /** Whether a role is on a local model: Claude Code then needs the longer time limits, whatever the chat runs on. */
  const roleOnLocalModel = (roles: Record<ClaudeModelRole, RoleTarget | null>): boolean =>
    Object.values(roles).some((t) => t !== null && 'provider' in t && t.provider.localModels);

  /** The gateway's routes, for the fingerprint: which name goes to which provider's model. */
  function routesSignature(routes: Record<string, GatewayModelRoute>): string[] {
    return Object.entries(routes)
      .map(([name, r]) => `${name}=>${r.providerId}/${r.model}`)
      .sort();
  }

  /**
   * Claude Code for a provider's model (going public, step 8; M3): it talks to Sink's model gateway, never to the
   * provider, and gets a pass instead of the key. Each role goes where Settings → Models says; an unset role is the
   * chat's own model, so Claude Code never asks for a model no provider has. A role on one of Claude Code's own
   * sign-in models keeps Claude Code's login (the pass then goes in a header of Sink's own), else the pass is its key.
   */
  async function providerEnv(
    route: { provider: HarnessProvider; model: string; name: string },
    roles: Record<ClaudeModelRole, RoleTarget | null>,
    harnessesBin: string | null,
    litellm: LiteLLMRuntimeConfig,
  ): Promise<ClaudeEnv> {
    const { provider, model, name: main } = route;
    const signedIn = litellm.signIns?.includes('claude') === true;
    const appliedLimits = providerLimits(route);
    const login =
      signedIn && CLAUDE_MODEL_ROLES.some((r) => roles[r] !== null && 'signIn' in roles[r]);
    // Every provider's model goes by its picker name, which no other model has (not another provider's model of the
    // same name, nor one of Claude Code's own: review M3, finding 10); sign-in models keep Claude Code's own names.
    const routes: Record<string, GatewayModelRoute> = {
      [main]: { providerId: provider.id, model, usedFor: ["this chat's model"] },
    };
    const nameOf = (role: ClaudeModelRole): string => {
      const t = roles[role];
      if (!t) return main;
      if ('signIn' in t) return login ? t.signIn : main;
      const name = providerModelId(t.provider, t.model);
      addRoleRoute(routes, name, t, role);
      return name;
    };
    const validRoles = {
      opus: nameOf('opus'),
      sonnet: nameOf('sonnet'),
      haiku: nameOf('haiku'),
      subagent: nameOf('subagent'),
    };
    const slowModels = provider.localModels || roleOnLocalModel(roles);
    const env = buildClaudeSubprocessEnv({
      harnessesBin,
      baseUrl: await litellm.gateway.anthropicAddressForClaude(),
      localModels: provider.localModels,
      slowModels,
      validRoles,
      limits: appliedLimits,
    });
    const limitsSignature = buildLimitsSignature(appliedLimits);
    // Another provider, model, role or Local models setting starts Claude Code again before the next message. A new
    // key or address doesn't: the gateway reads them for each request.
    const fingerprint = JSON.stringify({
      provider: providerName(provider),
      model,
      roles: validRoles,
      routes: routesSignature(routes),
      login,
      localModels: provider.localModels,
      slowModels,
      limitsSignature,
    });
    return {
      env,
      fingerprint,
      appliedLimits,
      limitsSignature,
      ownModels: false,
      gateway: {
        door: litellm.gateway,
        grant: { label: 'Claude Code', anthropicRoutes: routes, anthropicLogin: login },
        passIn: login ? 'header' : 'key',
      },
    };
  }

  /**
   * Claude Code with its own sign-in (going public, step 9): its own login and models, exactly as when run by hand.
   * Roles on its own models are only names. A role on a provider's model (M3) sends Claude Code through Sink's model
   * gateway: that role's model goes to its provider with the provider's key, everything else to Anthropic unchanged,
   * with Claude Code's login. Without such a role nothing goes through Sink.
   */
  async function signInEnv(
    roles: Record<ClaudeModelRole, RoleTarget | null>,
    harnessesBin: string | null,
    litellm: LiteLLMRuntimeConfig,
  ): Promise<ClaudeEnv> {
    const appliedLimits: AppliedClaudeModelLimits = { resolvedModelId: null };
    const routes: Record<string, GatewayModelRoute> = {};
    // A provider's model goes by its picker name here: it can never be taken for one of Claude Code's own names.
    const nameOf = (role: ClaudeModelRole): string | undefined => {
      const t = roles[role];
      if (!t) return undefined;
      if ('signIn' in t) return t.signIn;
      const name = providerModelId(t.provider, t.model);
      addRoleRoute(routes, name, t, role);
      return name;
    };
    const validRoles = {
      opus: nameOf('opus'),
      sonnet: nameOf('sonnet'),
      haiku: nameOf('haiku'),
      subagent: nameOf('subagent'),
    };
    const viaGateway = Object.keys(routes).length > 0;
    const slowModels = roleOnLocalModel(roles);
    const env = buildClaudeSubprocessEnv({
      harnessesBin,
      ...(viaGateway ? { baseUrl: await litellm.gateway.anthropicAddressForClaude() } : {}),
      localModels: false,
      slowModels,
      validRoles,
    });
    const limitsSignature = buildLimitsSignature(appliedLimits);
    const fingerprint = JSON.stringify({
      signIn: true,
      roles: validRoles,
      routes: routesSignature(routes),
      slowModels,
    });
    return {
      env,
      fingerprint,
      appliedLimits,
      limitsSignature,
      ownModels: Object.values(validRoles).every((name) => name === undefined),
      ...(viaGateway
        ? {
            gateway: {
              door: litellm.gateway,
              grant: { label: 'Claude Code', anthropicRoutes: routes, anthropicLogin: true },
              passIn: 'header' as const,
            },
          }
        : {}),
    };
  }

  function resolvePermissionMode(
    approvalMode: ApprovalMode,
    permissionModes?: Record<string, string>,
    extraControlValues?: Record<string, string | boolean>,
  ): ClaudePermissionMode {
    const nativeMode = permissionModes?.permissionMode;
    if (
      typeof nativeMode === 'string' &&
      VALID_EXTRA_PERMISSION_MODES.has(nativeMode as ClaudePermissionMode)
    ) {
      return nativeMode as ClaudePermissionMode;
    }
    const extraMode = extraControlValues?.claudePermissionMode;
    if (
      typeof extraMode === 'string' &&
      extraMode !== 'from_approval_mode' &&
      VALID_EXTRA_PERMISSION_MODES.has(extraMode as ClaudePermissionMode)
    ) {
      return extraMode as ClaudePermissionMode;
    }
    return approvalMode === 'auto' ? 'bypassPermissions' : 'default';
  }

  function buildExtraControls(): HarnessExtraControl[] {
    return [];
  }

  /** Claude Code's own model by the name its list gives it, or by the full name behind that one. */
  function ownModel(name: string): ClaudeSdkModelInfo | undefined {
    return (
      claude.signInModels.find((m) => m.value === name) ??
      claude.signInModels.find((m) => m.resolvedModel === name)
    );
  }

  /**
   * Whether Settings → Models' roles could change what one of Claude Code's short names means: `opus`, `sonnet` and
   * `haiku` follow their role, and `default` the role of the one it is on this plan (checked with Claude Code 2.1.357).
   * A full name, such as `claude-haiku-5-5`, is always that model.
   */
  function roleCanChange(
    name: string,
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): boolean {
    const roles = roleTargets(litellm);
    if (name === 'default') return Boolean(roles.opus || roles.sonnet || roles.haiku);
    // `[1m]` is the same model with a longer context.
    const short = name.replace(/\[1m\]$/, '');
    return CLAUDE_MODEL_ROLES.some((r) => r !== 'subagent' && r === short && roles[r] !== null);
  }

  /** `claudeModelRoute` for a chat: the model picked for a chat is always exactly that model (owner, 2026-12-23). */
  function chatModelRoute(
    model: string | null | undefined,
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): ClaudeModelRoute {
    const route = claudeModelRoute(model, litellm);
    if (!('signIn' in route) || !roleCanChange(route.name, litellm)) return route;
    const listed = ownModel(route.name);
    const full = listed?.resolvedModel?.trim();
    // Never the short name: it would quietly go to the role's model.
    if (!full || roleCanChange(full, litellm)) {
      throw new Error(
        `Claude Code hasn't said which model "${listed?.displayName || route.name}" is, and a role in Settings → Models could send it elsewhere. Try again, or choose another model for this chat.`,
      );
    }
    return { ...route, name: full };
  }

  /** Whether a chat's model can have Claude Code's Auto mode: Claude Code says it for each model of its own sign-in. */
  function autoSupport(
    modelId: string | null | undefined,
    litellm: Pick<LiteLLMRuntimeConfig, 'signIns'>,
  ): ClaudeAutoSupport {
    const own = modelId ? signInModelName(modelId) : null;
    if (own === null || !litellm.signIns?.includes('claude')) return CLAUDE_AUTO_NEEDS_SIGN_IN;
    const listed = ownModel(own);
    if (!listed) return null;
    return listed.supportsAutoMode === true || "Claude Code doesn't offer Auto for this model";
  }

  /**
   * A provider's model offers the effort levels Claude Code itself reported for it in a chat (local-model recovery,
   * plan PR 1) or when the picker opened (`askProviderEffort`), and none before Claude Code has reported (CHAT.md: the
   * picker shows what the harness last reported). Claude Code reports every level it has for any model it doesn't know,
   * so where levels are ticked in Settings → Models, or the provider lists them, only those are offered (owner,
   * 2026-12-28). It has no Off: a model with nothing else ticked keeps Claude Code's own levels.
   */
  function providerModelEffort(
    id: string,
    m: Pick<ModelLimits, 'thinks' | 'thinkingLevels'>,
  ): Pick<
    HarnessModelOption,
    'supportsEffort' | 'effortLevels' | 'defaultEffort' | 'effortPendingReason'
  > {
    const reported = claude.providerModelEfforts.get(id);
    const option = reported ? mapSdkModelsToOptions([{ value: id, ...reported }])[0] : undefined;
    if (!option?.supportsEffort) {
      return {
        supportsEffort: false,
        effortLevels: [],
        effortPendingReason: claude.effortAsks.has(id)
          ? 'asking Claude Code for the levels of this model…'
          : 'Claude Code reports the effort levels for this model with the first message',
      };
    }
    const ticked = m.thinks
      ? (option.effortLevels ?? []).filter((l) => m.thinkingLevels?.some((t) => t === l.id))
      : [];
    if (ticked.length) {
      const start = ticked.find((l) => l.id === option.defaultEffort) ?? ticked[0];
      return { supportsEffort: true, effortLevels: ticked, defaultEffort: start.id };
    }
    return {
      supportsEffort: true,
      effortLevels: option.effortLevels,
      ...(option.defaultEffort ? { defaultEffort: option.defaultEffort } : {}),
    };
  }

  function buildCapabilitiesCache(
    litellmConfig: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): HarnessCapabilitiesCache {
    const models: HarnessCapabilitiesCache['models'] = [];
    // Settings → Providers (going public, step 8): each Anthropic-format provider's models, as their own group, named
    // like the other harnesses name them. A provider that can't be reached keeps its last list, saying so.
    for (const p of providersOf(litellmConfig.providers, 'anthropic')) {
      for (const m of p.models.anthropic ?? []) {
        models.push({
          id: `${providerName(p)}/${m.name}`,
          label: m.name,
          provider: providerName(p),
          group: `${p.name} · ${PROVIDER_TYPE_LABELS[p.type]}`,
          ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
          ...(p.offline ? { description: `${p.name} is offline` } : {}),
          ...providerModelEffort(`${providerName(p)}/${m.name}`, m),
        });
      }
    }
    // Claude Code's own sign-in (going public, step 9): its own models as the group "Claude Code", while **Use own
    // sign-in** is On and signed in, as Claude Code lists them when it runs with that login.
    if (litellmConfig.signIns?.includes('claude')) {
      const own = mapSdkModelsToOptions(claude.signInModels);
      for (const m of own) {
        const auto = autoSupport(signInModelId(m.id), litellmConfig);
        models.push({
          ...m,
          id: signInModelId(m.id),
          provider: SIGN_IN_PROVIDER,
          group: 'Claude Code',
          ...(auto ? { permissionModes: { permissionMode: { auto } } } : {}),
        });
      }
    }
    const slashCommands = filterClaudeSlashCommands(claude.cachedSlashCommands);

    const anyModelSupportsEffort = models.some((m) => m.supportsEffort);

    return {
      harnessId: 'claude',
      updatedAt: claude.capabilitiesUpdatedAt,
      models,
      defaultModel: resolveDefaultClaudeModel(litellmConfig),
      effortLevels: anyModelSupportsEffort ? CLAUDE_EFFORT_LEVELS : [],
      defaultEffort: anyModelSupportsEffort ? 'medium' : null,
      slashCommands,
      approvalModes: ['ask', 'auto'],
      permissionModeGroups: CLAUDE_PERMISSION_MODE_GROUPS,
      extraControls: buildExtraControls(),
      supportsSteer: true,
      supportsNativeQueue: false,
      supportsEditMessage: false,
      supportsRetryTurn: false,
      supportsAttachments: true,
      supportedAttachmentTypes: ['image', 'text', 'file'],
      supportsContextUsage: true,
    };
  }

  return {
    toPositiveInt,
    resolveDefaultClaudeModel,
    buildClaudeEnv,
    resolvePermissionMode,
    autoSupport,
    chatModelRoute,
    roleCanChange,
    buildExtraControls,
    buildCapabilitiesCache,
  };
}

/** A role's model: a provider's, or one of Claude Code's own sign-in models. */
type RoleTarget = { provider: HarnessProvider; model: string } | { signIn: string };

/** How Claude Code starts: its environment, and the gateway pass it needs (made when its program starts). */
export interface ClaudeEnv {
  env: Record<string, string | undefined>;
  fingerprint: string;
  appliedLimits: AppliedClaudeModelLimits;
  limitsSignature: string;
  /**
   * Claude Code runs on its own sign-in with no role changed in Settings → Models, so the models it reports are its own
   * list, as when run by hand (the picker's group "Claude Code"). With a role changed it reports that role's model.
   */
  ownModels: boolean;
  /**
   * The pass's rights, and where Claude Code carries it: as its key (`ANTHROPIC_API_KEY`), or, next to its own login,
   * in a header of Sink's own (`ANTHROPIC_CUSTOM_HEADERS`), since a key would replace the login.
   */
  gateway?: { door: ModelGateway; grant: GatewayGrant; passIn: 'key' | 'header' };
}

export interface ClaudeModels {
  toPositiveInt(value: unknown): number | undefined;
  resolveDefaultClaudeModel(
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns'>,
  ): string | null;
  buildClaudeEnv(
    litellm: LiteLLMRuntimeConfig,
    activeModel: string | null | undefined,
    dataDirOverride?: string,
  ): Promise<ClaudeEnv>;
  resolvePermissionMode(
    approvalMode: ApprovalMode,
    permissionModes?: Record<string, string>,
    extraControlValues?: Record<string, string | boolean>,
  ): ClaudePermissionMode;
  autoSupport(
    modelId: string | null | undefined,
    litellm: Pick<LiteLLMRuntimeConfig, 'signIns'>,
  ): ClaudeAutoSupport;
  chatModelRoute(
    model: string | null | undefined,
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): ClaudeModelRoute;
  roleCanChange(
    name: string,
    litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): boolean;
  buildExtraControls(): HarnessExtraControl[];
  buildCapabilitiesCache(
    litellmConfig: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'claudeRoles'>,
  ): HarnessCapabilitiesCache;
}
