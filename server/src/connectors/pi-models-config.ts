import path from 'node:path';
import type { HarnessFormat, ModelLimits } from '@sink/shared';
import { readHarnessConfigFile, settingsFolderOf } from '../agents/config-files.js';
import { addSinkFile } from '../agents/sink-place.js';
import { getSinkGeneratedDir } from '../agents/paths.js';
import { gatewayProviderAddress } from '../model-gateway.js';
import {
  OPENAI_COMPAT,
  PROVIDER_PREFIX,
  modelsIn,
  providerKeyEnv,
  providerName,
  providersOf,
} from './harness-providers.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from './types.js';

/**
 * The formats Pi talks in: OpenAI-compatible, and Google's own (the Gemini API), which Pi has built in. Google's models
 * need Google's own format: in the OpenAI-compatible one Pi can't send back the code Google gives with each tool use
 * (spike S3, 2026-12-16).
 */
export const PI_FORMATS: readonly HarnessFormat[] = ['openai', 'google'];

// Pi's providers (harness-providers.ts names them).
export const PI_PROVIDER_PREFIX = PROVIDER_PREFIX;
export const piProviderName = providerName;
export const piProviderKeyEnv = providerKeyEnv;
export const piProviders = (providers: readonly HarnessProvider[] | undefined) =>
  providersOf(providers, PI_FORMATS);

/**
 * How Pi (and dsh, which uses the same library) talks to a provider: Google's own format for a provider with it (it
 * speaks no other, see formatsProblem), else the OpenAI-compatible one. Always through Sink's model gateway at
 * `gateway` (M3): the address is the provider's door there, which passes on to the provider's own address.
 */
export function piApiOf(
  provider: HarnessProvider,
  gateway: string,
): {
  api: 'google-generative-ai' | 'openai-completions';
  baseUrl: string;
  format: HarnessFormat;
} {
  const format: HarnessFormat = provider.models.google !== undefined ? 'google' : 'openai';
  return {
    api: format === 'google' ? 'google-generative-ai' : 'openai-completions',
    baseUrl: gatewayProviderAddress(gateway, provider.id, format),
    format,
  };
}

function piProviderEntry(provider: HarnessProvider, gateway: string): Record<string, unknown> {
  const { api, baseUrl, format } = piApiOf(provider, gateway);
  return {
    baseUrl,
    api,
    // A leading `$` makes Pi read the key from its environment (see buildPiChildEnv): the program's gateway pass.
    apiKey: `$${piProviderKeyEnv(provider)}`,
    ...(api === 'openai-completions' ? { compat: { ...OPENAI_COMPAT } } : {}),
    models: modelsIn(provider, format).map((m) => ({
      id: m.name,
      name: m.name,
      ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
      ...(m.maxOutputTokens ? { maxTokens: m.maxOutputTokens } : {}),
      ...piAbilities(m, api),
    })),
  };
}

type PiApi = 'google-generative-ai' | 'openai-completions';

/**
 * The levels Pi can send on Google's own format: Off (it turns thinking off) and Google's Minimal to XHigh. Pi stops
 * with an error before sending for any other (Max), so it is never offered there (GPT review of the recovery, 3).
 */
const PI_GOOGLE_LEVELS: ReadonlySet<string> = new Set([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]);

/** Whether Pi can send this level on this format. */
export function piSends(api: PiApi, level: string): boolean {
  return api !== 'google-generative-ai' || PI_GOOGLE_LEVELS.has(level);
}

/** Pi's thinking levels (Pi's `ThinkingLevel`), in Pi's order. */
const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * The value Pi sends for Off when the user ticked it: the OpenAI-compatible standard's "no thinking" value for
 * `reasoning_effort`. Pi sends nothing for Off unless its map names a value, and some models then think anyway (#20).
 * Checked against the owner's servers live before merging (RECOVERY-PLAN.md, risks).
 */
export const PI_OFF_EFFORT = 'none';

/**
 * What the user said a model can do (Settings → Models), in Pi's own model fields (Pi's docs, models.md "Map thinking
 * levels"; local-model recovery, plan PR 3). Unset says nothing, so Pi fills in what it did before (reasoning off, text
 * only). Thinks Yes: `reasoning: true`, and with ticked levels a `thinkingLevelMap` that offers exactly those: each
 * ticked level sends its own name, Off sends PI_OFF_EFFORT, the others are hidden (null). No ticked level leaves Pi's
 * own levels.
 */
export function piAbilities(
  m: Pick<ModelLimits, 'thinks' | 'thinkingLevels' | 'seesImages'>,
  api: PiApi = 'openai-completions',
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (m.thinks !== undefined) out.reasoning = m.thinks;
  if (m.thinks && m.thinkingLevels?.length) {
    const ticked = new Set<string>(m.thinkingLevels.filter((l) => piSends(api, l)));
    out.thinkingLevelMap = Object.fromEntries(
      PI_THINKING_LEVELS.map((level) => [
        level,
        !ticked.has(level) ? null : level === 'off' ? PI_OFF_EFFORT : level,
      ]),
    );
  }
  if (m.seesImages !== undefined) out.input = m.seesImages ? ['text', 'image'] : ['text'];
  return out;
}

// ---- Sink's providers files ---------------------------------------------------------------------------------------
//
// Sink never writes Pi's `models.json`: it is the owner's file (review M3 re-check, the critical finding). Each Pi that
// Sink starts gets a providers file of its own, made new in Sink's own place in Pi's settings folder (sink-place.ts),
// and Sink's Pi add-on (pi-extensions/sink-providers.ts) registers them. The file lives as long as its Pi: Sink removes
// it when that Pi has ended, and only if it still holds what Sink wrote. Sink never removes a file by its name, and
// never touches what an older Sink or anyone else left (GPT's second M3 re-check). No environment variable carries the
// list itself: a program's environment has a size limit, and a provider can have a thousand models.

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The text of Sink's providers file: one Pi provider per Settings → Providers provider of Pi's formats. */
export function piProvidersFileText(
  providers: readonly HarnessProvider[] | undefined,
  gateway: string,
): string {
  const out: Record<string, unknown> = {};
  for (const p of piProviders(providers)) out[piProviderName(p)] = piProviderEntry(p, gateway);
  return `${JSON.stringify({ providers: out }, null, 2)}\n`;
}

/**
 * Adds the providers file for a Pi about to start to Sink's own folder for generated files, next to the harnesses'
 * folders and never inside Pi's (`dataDir` is Sink's data folder; GPT's fourth M3 re-check), and returns its path, for
 * SINK_PI_PROVIDERS_FILE. The file is named after its content and never changed or removed (sink-place.ts): each Pi
 * reads exactly the providers it was started with, Pis started with the same settings share one file, and no edit
 * anyone makes there can be lost.
 */
export async function writePiProvidersFile(
  dataDir: string,
  litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'gateway'>,
): Promise<string> {
  const text = piProvidersFileText(litellm.providers, await litellm.gateway.address());
  return addSinkFile(dataDir, getSinkGeneratedDir(dataDir), 'pi-providers', '.json', text);
}

/**
 * The providers in Pi's `models.json` whose names start with `sink-`, Sink's names (read only; Sink never writes or
 * tidies the file). An older Sink may have put some of them there, but nothing proves who wrote one, so all are named
 * alike. `clashes` are those with the name of one of Sink's providers now: Pi uses Sink's instead.
 */
export async function piModelsFileSinkNames(
  piAgentDir: string,
  providers: readonly HarnessProvider[] | undefined,
): Promise<{ file: string; named: string[]; clashes: string[] }> {
  const file = path.join(piAgentDir, 'models.json');
  let named: string[] = [];
  try {
    const text = await readHarnessConfigFile(file, settingsFolderOf(piAgentDir));
    const doc = text === null ? null : (JSON.parse(text) as unknown);
    if (isRecord(doc) && isRecord(doc.providers))
      named = Object.keys(doc.providers).filter((name) => name.startsWith(PI_PROVIDER_PREFIX));
  } catch {
    // Not readable now, or not JSON: nothing to say about names.
  }
  const sinks = new Set(piProviders(providers).map(piProviderName));
  return { file, named, clashes: named.filter((name) => sinks.has(name)) };
}
