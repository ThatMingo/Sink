// What every harness is given: Settings → Providers through the model gateway, the own sign-ins and the saved defaults.
// LiteLLM is one of the providers like any other; the server's LITELLM_BASE_URL and LITELLM_API_KEY only make the first
// one of a new Sink (provider-settings.ts).
import { CLAUDE_MODEL_ROLES, CLAUDE_ROLE_SETTINGS, type HarnessId } from '@sink/shared';
import { ensureCodexConfigToml } from './connectors/codex-rpc.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from './connectors/types.js';
import { savedDefaultModel } from './connectors/harness-providers.js';
import { PI_FORMATS } from './connectors/pi-models-config.js';
import { redactSecrets, type SinkConfig } from './config.js';
import { ModelGateway } from './model-gateway.js';
import type { SinkStore } from './store.js';
import { getCodexHomeDir } from './agents/paths.js';
import { workspaceThere } from './workspace/host.js';

export class LiteLLMManager {
  private readonly config: SinkConfig;
  private readonly store: SinkStore;
  /** Settings → Providers as the harnesses use them (going public, step 7); set once the providers' checks exist. */
  private harnessProviders: () => HarnessProvider[] = () => [];
  private signIns: () => HarnessId[] = () => [];
  /**
   * The model gateway (M3): the one door from the harnesses to the providers, which adds the keys. It reads the
   * providers from here for each request, so a changed key or address counts at once.
   */
  readonly gateway: ModelGateway;

  constructor(config: SinkConfig, store: SinkStore) {
    this.config = config;
    this.store = store;
    this.gateway = new ModelGateway({
      providers: () => this.harnessProviders(),
      log: (level, message) => {
        const safe = redactSecrets(message, config);
        if (level === 'error') store.recordError('gateway', safe);
        if (level !== 'info') console.warn(`[sink:gateway] ${safe}`);
        else if (store.getSettings().general.detailedLog) console.log(`[sink:gateway] ${safe}`);
      },
    });
  }

  /** Where the harnesses' providers come from (the providers' latest checks). */
  useHarnessProviders(source: () => HarnessProvider[]): void {
    this.harnessProviders = source;
  }

  /** Which harnesses' own sign-ins are On and signed in (going public, step 9). */
  useSignIns(source: () => HarnessId[]): void {
    this.signIns = source;
  }

  /**
   * What the harnesses get (going public, step 10): Settings → Providers (LiteLLM is one of them like any other), the
   * own sign-ins and the saved defaults.
   */
  getRuntimeConfig(): LiteLLMRuntimeConfig {
    const settings = this.store.getSettings();
    const providers = this.harnessProviders();
    const signIns = this.signIns();
    return {
      // A saved default goes to the provider it names while that provider lists it, or nowhere (second re-check, 28).
      defaultCodexModel: savedDefaultModel(
        { providers, signIns },
        settings.litellm.defaultCodexModel,
        'openai',
        'codex',
      ),
      defaultPiModel: savedDefaultModel({ providers }, settings.litellm.defaultPiModel, PI_FORMATS),
      providers,
      signIns,
      gateway: this.gateway,
      claudeRoles: Object.fromEntries(
        CLAUDE_MODEL_ROLES.flatMap((role) => {
          const id = settings.litellm[CLAUDE_ROLE_SETTINGS[role]]?.trim();
          return id ? [[role, id]] : [];
        }),
      ),
    };
  }

  /**
   * Delegates isolated Codex and Pi config syncing to the single authoritative writer per file
   * (SINK-12 & SINK-13). Never substitutes Sink-authored Codex instructions (SINK-10).
   *
   * One sync at a time, in the order asked: each writer reads its file, changes it and writes it back, so two at once
   * could put back what the other read before (a settings change lost to the start-up sync). Each takes the settings
   * when its turn comes. Resolves once this sync's writes are done; never rejects (a failure is recorded).
   */
  syncHarnessConfigs(): Promise<void> {
    const next = this.syncing.then(() => this.syncNow());
    this.syncing = next;
    return next;
  }

  private syncing: Promise<void> = Promise.resolve();

  private async syncNow(): Promise<void> {
    if (!(await workspaceThere())) return;
    const runtime = this.getRuntimeConfig();

    // Codex: its model list, in Sink's own place in Codex's folder (codex-rpc.ts; skipped passively if Codex isn't
    // installed yet). Pi needs nothing here: Sink gives each Pi its providers when it starts (pi-models-config.ts).
    await ensureCodexConfigToml(getCodexHomeDir(this.config.dataDir), runtime, {
      dataDir: this.config.dataDir,
      harnessesDir: this.config.harnessesDir,
      allowSkipWhenCodexMissing: true,
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.recordError('litellm', `Failed to sync Sink Codex config: ${msg}`);
    });
  }
}
