// Settings → Providers, as saved (PROVIDERS.md; going public, step 2).
import crypto from 'node:crypto';
import path from 'node:path';
import {
  cleanProviders,
  firstProviders,
  savedSettingsHaveSignIn,
  type Provider,
  withoutV1,
  type SinkSettings,
} from '@sink/shared';
import { keepCopy } from './data-files.js';

/** An address Sink can ask: http or https, with a host. */
export function isServerAddress(address: string): boolean {
  try {
    const u = new URL(address.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export class ProviderSettingsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** A word the screen can act on (for example `ask_keep_key`), next to the message for the person. */
    readonly code?: string,
    /** More for the screen, sent next to the code (for `ask_keep_key`: the version of the key asked about). */
    readonly extra?: Record<string, string>,
  ) {
    super(message);
  }
}

const newId = (): string => crypto.randomUUID();

/** The saved providers. With no list saved yet (a new Sink), LiteLLM, when the server names its address. */
export function readProviders(
  saved: { providers?: unknown } | null,
  serverLiteLLMAddress: string,
): Provider[] {
  return cleanProviders(saved?.providers) ?? firstProviders(serverLiteLLMAddress, newId);
}

/** A saved provider that an older Sink (before 2026-12-28) marked as the LiteLLM set on the server. */
export const wasServerLiteLLM = (saved: unknown): boolean =>
  Boolean(saved && (saved as { oldLiteLLMPath?: unknown }).oldLiteLLMPath === true);

/**
 * The provider that takes the server's key (LITELLM_API_KEY) into Settings → Providers at this start, once: the one a
 * new Sink just made, or the one an older Sink marked, which keeps its id and so its chats, roles and limits. The key
 * goes along only when that address had it before: the server's own, or the one the owner said yes to then.
 */
export function serverLiteLLM(
  saved: { providers?: unknown } | null,
  providers: readonly Provider[],
  { baseUrl, apiKey }: { baseUrl: string; apiKey: string },
  /** The address the owner said yes to (`litellm-key-address.json` of an older Sink). */
  saidYesTo: unknown,
): Provider | undefined {
  if (!apiKey.trim() || keyProblem(apiKey.trim())) return undefined;
  if (cleanProviders(saved?.providers) === null) return providers[0];
  const marked = (saved?.providers as unknown[]).find(wasServerLiteLLM) as { id?: unknown };
  const provider = providers.find((p) => p.id === marked?.id);
  if (!provider) return undefined;
  const had = [baseUrl, typeof saidYesTo === 'string' ? saidYesTo : '']
    .filter(Boolean)
    .map(withoutV1);
  return had.includes(withoutV1(provider.address)) ? provider : undefined;
}

/** True when a saved provider entry had a part that reading it dropped (it wasn't valid). */
function lostPart(raw: Record<string, unknown>, read: Provider): boolean {
  const formats = raw.formats;
  if (formats !== undefined && (!Array.isArray(formats) || formats.length !== read.formats.length))
    return true;
  if (raw.stats !== undefined && raw.stats !== null && !read.stats) return true;
  if (raw.manualModels !== undefined && !Array.isArray(raw.manualModels)) return true;
  if (raw.localModels !== undefined && typeof raw.localModels !== 'boolean') return true;
  return false;
}

/**
 * Review A, finding 3 and its re-check: a saved provider entry that can't be read as it is is never replaced or
 * dropped without a word. Sink keeps a copy of the settings file before it writes over it, and says how many entries
 * were read without a part and how many were left out; also when the saved providers aren't a list at all.
 */
export function warnUnreadProviders(
  raw: unknown,
  settingsFile: string,
  onDamaged: (message: string) => void,
): void {
  if (raw === undefined) return;
  const read = cleanProviders(raw) ?? [];
  const asIs = new Set(read.map((p) => p.id));
  let rebuilt = 0;
  let dropped = 0;
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    for (const item of raw) {
      const id = item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined;
      const fresh = typeof id === 'string' && !seen.has(id);
      if (typeof id === 'string') seen.add(id);
      if (fresh && asIs.has(id)) {
        // Read, but with a part lost (such as formats that weren't valid): said too.
        if (lostPart(item as Record<string, unknown>, read.find((p) => p.id === id) as Provider))
          rebuilt += 1;
        continue;
      }
      dropped += 1;
    }
  }
  const notList = !Array.isArray(raw);
  if (!rebuilt && !dropped && !notList) return;
  const copy = keepCopy(settingsFile);
  if (!copy)
    throw new Error(`Cannot read every provider in ${settingsFile} and cannot keep a copy`);
  const count = (n: number) => (n === 1 ? 'One provider' : `${n} providers`);
  const parts = [
    notList ? 'The providers in settings.json are not a list, so Sink could not read them.' : '',
    rebuilt
      ? `${count(rebuilt)} in settings.json could not be read whole and ${rebuilt === 1 ? 'was' : 'were'} read without the part that couldn't be read; check ${rebuilt === 1 ? 'it' : 'them'} in Settings → Providers.`
      : '',
    dropped
      ? `${count(dropped)} in settings.json could not be read and ${dropped === 1 ? 'was' : 'were'} left out of Settings → Providers.`
      : '',
  ].filter(Boolean);
  onDamaged(`${parts.join(' ')} A copy of the file was kept as ${path.basename(copy)}.`);
}

/**
 * At start: reports saved providers that couldn't be read as they were, and a user name or password taken out of a
 * saved address (also from the older places, review A re-check 2, finding 17). True when the settings file must be
 * written again: the providers changed (for example the server's LiteLLM address became a provider, so its id lasts),
 * or a sign-in was taken out (so it doesn't stay in the file).
 */
export function checkSavedSettings(
  saved: Record<string, unknown> | null,
  providers: readonly Provider[],
  settingsFile: string,
  onDamaged: (message: string) => void,
): boolean {
  warnUnreadProviders(saved?.providers, settingsFile, onDamaged);
  const hadSignIn = savedSettingsHaveSignIn(saved);
  if (hadSignIn)
    onDamaged(
      'A saved address in Settings held a user name or password. Sink took it out of the address; put a password in the key field.',
    );
  return hadSignIn || JSON.stringify(saved?.providers ?? null) !== JSON.stringify(providers);
}

/** The settings with Server Stats' rows only for providers that are still there (a removed server's rows go with it). */
export function withRowsOfProviders(settings: SinkSettings): SinkSettings {
  const ids = new Set(settings.providers.map((p) => p.id));
  const rows = Object.fromEntries(
    Object.entries(settings.serverStats.rows).filter(([id]) => ids.has(id)),
  );
  return { ...settings, serverStats: { rows } };
}

/** A key is one line of visible text, as a request header can carry it (review A re-check, finding 18). */
export function keyProblem(key: string): string | null {
  return /^[\x21-\x7e]+$/.test(key)
    ? null
    : 'The key can only hold letters, digits and signs, without spaces, line breaks or accents.';
}

/** Review A, finding 17: no address in Settings holds a user name or password. */
export const SIGN_IN_PROBLEM = 'Leave the sign-in out of the address; use the key field.';
