// ============================================================================
// Sink Web: the Settings → Providers providers, for the Pi that Sink starts
// ============================================================================
// Loaded per run with `pi --mode rpc -e <path>`, only by the Pis Sink starts. It reads Sink's own providers file (named
// by SINK_PI_PROVIDERS_FILE, written by Sink right before the start: pi-models-config.ts) and registers each provider
// with Pi. So Sink never writes Pi's `models.json`: that file is the owner's alone (review M3 re-check, the critical finding).
//
// A provider registered here wins over a `models.json` provider of the same name for its models, address and key
// (Pi's own order: built in, then models.json, then extensions). Names starting with `sink-` are Sink's.
//
// Runs inside Pi, in the Workspace. It holds no key: each provider's key is Pi's gateway pass, read by Pi from the
// variable the file names.
// ============================================================================
import { readFileSync } from 'node:fs';

/** The environment variable that names Sink's providers file. */
export const SINK_PI_PROVIDERS_ENV = 'SINK_PI_PROVIDERS_FILE';

/**
 * What Pi itself fills in for a model of `models.json` that leaves it out (Pi's provider-composer). A model registered
 * by an extension gets nothing filled in, so Sink fills in the same: Pi treats Sink's models exactly as it did when
 * they were in `models.json`, and nothing is claimed that the provider didn't report or the owner didn't set in
 * Settings → Models (SINK-14; local-model recovery: the owner's own Thinks, Levels and Sees images win, piAbilities).
 */
export const PI_MODEL_DEFAULTS = Object.freeze({
  reasoning: false,
  input: ['text'] as const,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 16384,
});

interface PiProvidersAPI {
  registerProvider(name: string, config: Record<string, unknown>): void;
}

type Entry = Record<string, unknown> & {
  compat?: Record<string, unknown>;
  models?: Array<Record<string, unknown>>;
};

/** Pi's provider config for one of Sink's providers: the models with Pi's defaults and the provider's switches. */
export function piProviderConfig(entry: Entry): Record<string, unknown> {
  const { compat, models, ...provider } = entry;
  return {
    ...provider,
    // An extension's provider takes no switches of its own: each model carries them, as models.json gave them.
    models: (models ?? []).map((model) => ({
      ...PI_MODEL_DEFAULTS,
      input: [...PI_MODEL_DEFAULTS.input],
      cost: { ...PI_MODEL_DEFAULTS.cost },
      ...model,
      ...(compat ? { compat: { ...compat } } : {}),
    })),
  };
}

export default function sinkProviders(pi: PiProvidersAPI): void {
  const file = process.env[SINK_PI_PROVIDERS_ENV];
  if (!file) return;
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    // Said, not hidden: a Pi without Sink's providers can't answer a chat on one of them.
    throw new Error(
      `Sink's providers file (${file}) can't be read: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  const providers = (doc as { providers?: unknown } | null)?.providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers))
    throw new Error(`Sink's providers file (${file}) has no providers.`);
  for (const [name, entry] of Object.entries(providers as Record<string, Entry>))
    pi.registerProvider(name, piProviderConfig(entry));
}
