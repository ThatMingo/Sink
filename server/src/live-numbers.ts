/**
 * Server Stats' live numbers from an own server (LOCAL-MODELS.md "Local model servers"; going public, step 12): only
 * standard addresses, the same for every server. The numbers address (the one the user typed, or `/metrics`) answers
 * in Prometheus text or JSON, told apart by the answer; Ollama's `/api/ps` gives the loaded models. A server that starts
 * other model servers (llama-swap) also gives the numbers of the model it has loaded. Nothing here knows a
 * server by its brand: the one list of servers Sink knows is `shared/src/known-servers.ts`. The key goes only to the
 * server's own scheme, computer and port, never along a redirect (`askOnce`), and nothing that holds it reaches the screen.
 */
import {
  KNOWN_SERVERS,
  LOADED_MODELS_FIELD_PREFIX,
  LOADED_MODEL_FIELD,
  NO_MODEL_LOADED,
  flattenFields,
  knownServer,
  loadedModelsAddressOf,
  numbersFromText,
  prometheusAbout,
  withoutV1,
  type Provider,
  type ServerNumbers,
} from '@sink/shared';
import {
  askNumbers,
  askOnce,
  checkLimits,
  failedAnswer,
  parseJson,
  type Limits,
  type ProviderCheckOptions,
  type ProviderFetch,
  type Reply,
} from './provider-checks.js';
import { numbersKeyMayGoTo, removeKey, withoutKey } from './provider-keys.js';

type Fields = Record<string, number | string | boolean | null>;

/** At most this many fields from one server, the numbers address's first. */
const MAX_FIELDS = 400;

/** Each question's time limit: Server Stats asks every second while shown, so a server off shouldn't hold it long. */
const TIMEOUT_MS = 4000;

/** The text of a whole 2xx answer, or null. */
const okText = (r: Reply): string | null =>
  r.kind === 'http' && !r.tooBig && r.status >= 200 && r.status < 300 ? r.text : null;

const refused = (r: Reply) => r.kind === 'http' && (r.status === 401 || r.status === 403);

/** Ollama's /api/ps: `{ models: [...] }`, as `ps.models.0.name` and so on; null when it isn't one. */
function loadedModelsFrom(text: string): Fields | null {
  const json = parseJson(text);
  if (!json || typeof json !== 'object' || !Array.isArray((json as { models?: unknown }).models))
    return null;
  return flattenFields(json, LOADED_MODELS_FIELD_PREFIX);
}

interface StartedModel {
  name: string;
  ready: boolean;
  /** Its own address, as the server that started it reaches it. */
  proxy: string;
}

/** The models a server says it has started, from its `runningPath`; null when the answer isn't such a list. */
function startedModels(text: string): StartedModel[] | null {
  const list = (parseJson(text) as { running?: unknown } | null | undefined)?.running;
  if (!Array.isArray(list)) return null;
  // Only these: the list also holds each model's whole start command.
  return list
    .filter((m) => typeof m?.model === 'string')
    .map((m) => ({
      name: m.model.slice(0, 200),
      ready: m.state === 'ready',
      proxy: typeof m.proxy === 'string' ? m.proxy : '',
    }));
}

/**
 * A started model's address as Sink reaches it: "localhost" there is the server's computer. Null for any other
 * computer: Sink asks only the one the user added.
 */
function modelAddress(proxy: string, serverAddress: string): string | null {
  try {
    const model = new URL(proxy);
    const server = new URL(serverAddress.trim());
    if (model.protocol !== 'http:' && model.protocol !== 'https:') return null;
    if (/^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/.test(model.hostname))
      model.hostname = server.hostname;
    if (model.hostname !== server.hostname) return null;
    return `${model.origin}${model.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/**
 * The numbers with the part a known server gives only in JSON at the same address, such as how far it has read the
 * prompt it works on. Asked the same way as the numbers, with the same key; without an answer the numbers stay as they are.
 */
async function withJsonPart(
  fetchImpl: ProviderFetch,
  url: string,
  sent: string | null,
  fields: Fields,
  limits: Limits,
): Promise<Fields> {
  const part = knownServer(fields)?.jsonPart;
  if (!part) return fields;
  const headers = {
    accept: 'application/json',
    ...(sent ? { authorization: `Bearer ${sent}` } : {}),
  };
  // `sent` was already allowed to go to this very address.
  const text = okText(await askOnce(fetchImpl, url, headers, { ...limits, providerAddress: url }));
  const json = text === null ? null : (parseJson(text) as Record<string, unknown> | null);
  const live = json && typeof json === 'object' ? json[part] : undefined;
  return live && typeof live === 'object' ? { ...fields, ...flattenFields(live, part) } : fields;
}

interface LoadedNumbers {
  fields: Fields;
  text: string | null;
  notice?: string;
}

/**
 * The numbers of the model that a server such as llama-swap has loaded now (issue 156): each of its models can run at
 * its own port, so one typed address is wrong as soon as another model is loaded. Sink asks the model at its own
 * address, never through the server's pass-through, which loads a model that isn't there and counts as use, so the
 * model would never unload while Server Stats is open. The model's address gets a key only when the user chose one for
 * the numbers (`numbersKey`), and only on the server's own computer.
 */
async function loadedModelNumbers(
  fetchImpl: ProviderFetch,
  address: string,
  runningPath: string,
  headers: Record<string, string>,
  numbersKey: string | null,
  limits: Limits,
): Promise<LoadedNumbers | null> {
  const list = okText(
    await askOnce(fetchImpl, `${withoutV1(address)}${runningPath}`, headers, limits),
  );
  const models = list === null ? null : startedModels(list);
  if (!models) return null;
  const ready = models.filter((m) => m.ready);
  const words = models.map((m) => (m.ready ? m.name : `${m.name} (not ready)`)).join(', ');
  const loaded: Fields = { [LOADED_MODEL_FIELD]: words || NO_MODEL_LOADED };
  let notice: string | undefined;
  // Several at once: the first by name that reports numbers (the server sorts them).
  for (const m of ready.slice(0, 4)) {
    const at = modelAddress(m.proxy, address);
    if (!at) {
      notice ??= `${m.name} runs at ${m.proxy || 'an unknown address'}, not on this server's computer, so Sink doesn't ask it for numbers.`;
      continue;
    }
    const { url, reply, sent } = await askNumbers(
      fetchImpl,
      { address: at },
      numbersKeyMayGoTo(at, address) ? numbersKey : null,
      { ...limits, providerAddress: at },
    );
    const text = okText(reply);
    const fields = text === null ? null : numbersFromText(text);
    if (fields && text !== null) {
      const all = await withJsonPart(fetchImpl, url, sent, fields, limits);
      return { fields: { ...loaded, ...all }, text };
    }
    notice ??=
      reply.kind === 'network'
        ? `No numbers from ${m.name}: Sink gets no answer from ${url}. The model's own server must accept other computers (for Strata: --host 0.0.0.0 in its start command), and that computer's firewall must let the port through.`
        : `No numbers from ${m.name}. ${whyNot(url, reply, sent, limits, address, false)}`;
  }
  return { fields: loaded, text: null, ...(notice ? { notice } : {}) };
}

/** Why an address gave no numbers, in plain words. */
function whyNot(
  address: string,
  reply: Reply,
  sent: string | null,
  limits: Limits,
  serverAddress: string,
  ownAddress: boolean,
): string {
  if (okText(reply) !== null) return `${address} has no numbers Sink can read.`;
  if (reply.kind === 'http' && reply.status === 404) return `${address} isn't offered (404).`;
  const answer = failedAnswer('Live numbers', address, reply, sent, limits);
  let elsewhere = '';
  if (refused(reply) && !ownAddress) {
    if (sent) elsewhere = " Check Numbers key on this server's card in Settings → Providers.";
    else if (numbersKeyMayGoTo(address, serverAddress))
      elsewhere = " It wants a key: set Numbers key on this server's card in Settings → Providers.";
    else
      elsewhere =
        " Sink sends a key only to the server's own computer, the same way (http or https) as the server.";
  }
  const words = (answer.detail ?? 'no answer').trim();
  // The server's own words may end without a full stop.
  const stop = elsewhere && !/[.!?]$/.test(words) ? '.' : '';
  return `${address}: ${words}${stop}${elsewhere}`;
}

export interface LiveNumbersOptions {
  /** Also give what the server says about each number (Settings → Server Stats' list). */
  about?: boolean;
  /** The key for numbers at another port of the server's computer, when the user chose one. */
  numbersKey?: string | null;
  fetchImpl?: ProviderFetch;
  timeoutMs?: number;
  now?: () => Date;
}

/** Reads an own server's live numbers for Server Stats. `key` is the key Sink has for the provider (or none). */
export async function readLiveNumbers(
  provider: Pick<Provider, 'id' | 'name' | 'address' | 'stats'>,
  key: string | null,
  opts: LiveNumbersOptions = {},
): Promise<ServerNumbers> {
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as ProviderFetch);
  const checkOpts: ProviderCheckOptions = {
    timeoutMs: opts.timeoutMs ?? TIMEOUT_MS,
    totalMs: (opts.timeoutMs ?? TIMEOUT_MS) * 2,
    maxBytes: 4 * 1024 * 1024,
    maxTotalBytes: 8 * 1024 * 1024,
  };
  const limits = checkLimits(provider.address, checkOpts);
  const checkedAt = (opts.now ?? (() => new Date()))().toISOString();
  const json = { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' };
  const headers: Record<string, string> = key ? { ...json, authorization: `Bearer ${key}` } : json;
  const numbersKey = opts.numbersKey ?? null;
  const psUrl = loadedModelsAddressOf(provider);
  const [{ url: numbersUrl, reply: numbers, own: numbersOwn, sent }, ps] = await Promise.all([
    askNumbers(fetchImpl, provider, key, limits, numbersKey),
    askOnce(fetchImpl, psUrl, headers, limits),
  ]);
  const numbersText = okText(numbers);
  const psText = okText(ps);
  const textFields = numbersText !== null ? numbersFromText(numbersText) : null;
  const numbersFields =
    textFields && (await withJsonPart(fetchImpl, numbersUrl, sent, textFields, limits));
  const psFields = psText !== null ? loadedModelsFrom(psText) : null;
  // A server that starts others is known by its numbers; one without any may be such a server with them switched off.
  const starter = numbersFields
    ? knownServer(numbersFields)
    : KNOWN_SERVERS.find((s) => s.runningPath);
  const loaded =
    starter?.runningPath &&
    !psFields &&
    !provider.stats?.numbersAddress?.trim() &&
    numbers.kind === 'http' &&
    !refused(numbers)
      ? await loadedModelNumbers(
          fetchImpl,
          provider.address,
          starter.runningPath,
          headers,
          numbersKey,
          limits,
        )
      : null;
  const fields: Fields = {};
  for (const source of [loaded?.fields, numbersFields, psFields]) {
    for (const [k, v] of Object.entries(source ?? {})) {
      if (Object.keys(fields).length >= MAX_FIELDS) break;
      if (!(k in fields)) fields[k] = v;
    }
  }
  const base = withoutV1(provider.address);
  const cleanOf = (r: ServerNumbers, secret: string | null): ServerNumbers => ({
    ...r,
    ...(r.fields ? { fields: withoutKey(r.fields, secret) } : {}),
    ...(r.about ? { about: withoutKey(r.about, secret) as Record<string, string> } : {}),
    ...(r.message ? { message: removeKey(r.message, secret) } : {}),
    ...(r.notice ? { notice: removeKey(r.notice, secret) } : {}),
  });
  const clean = (r: ServerNumbers): ServerNumbers => cleanOf(cleanOf(r, key), numbersKey);
  if (Object.keys(fields).length) {
    // Running: the numbers address is the main one, so only its failure is worth a word (/api/ps is Ollama's alone).
    const notice = loaded
      ? loaded.notice
      : numbersFields
        ? undefined
        : numbers.kind === 'http' && numbers.status === 404 && psFields
          ? undefined
          : `Some numbers are missing. ${whyNot(numbersUrl, numbers, sent, limits, provider.address, numbersOwn)}`;
    return clean({
      providerId: provider.id,
      state: 'running',
      fields,
      ...(opts.about && (numbersFields || loaded?.text)
        ? {
            about: {
              ...prometheusAbout((numbersFields && numbersText) || ''),
              ...prometheusAbout(loaded?.text ?? ''),
            },
          }
        : {}),
      ...(notice ? { notice } : {}),
      ...(loaded ? { startsModels: true as const } : {}),
      checkedAt,
    });
  }
  // No numbers. Whether the server runs comes from its own address (/api/ps is always there); a numbers address on
  // another computer says nothing about it.
  const ownReplies = numbersOwn ? [numbers, ps] : [ps];
  if (ownReplies.every((r) => r.kind === 'network')) {
    return clean({
      providerId: provider.id,
      state: 'not_running',
      message: `${provider.name} isn't running, or the address is wrong: Sink gets no answer from ${base}.`,
      checkedAt,
    });
  }
  if (ownReplies.some(refused)) {
    return clean({
      providerId: provider.id,
      state: 'key_refused',
      message: key
        ? `${provider.name} refuses the key. Check it on its card in Settings → Providers.`
        : `${provider.name} needs a key. Add it on its card in Settings → Providers.`,
      checkedAt,
    });
  }
  return clean({
    providerId: provider.id,
    state: 'not_supported',
    message: `${provider.name} answers, but reports no numbers. ${whyNot(numbersUrl, numbers, sent, limits, provider.address, numbersOwn)}`,
    checkedAt,
  });
}

/** The scheme, computer and port of an address (without /v1 or any path), or null. */
function serverOrigin(address: string): string | null {
  try {
    return new URL(address.trim()).origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * LOCAL-MODELS.md "Server Stats": the chats on this server's models that are compacting now, by name (comma
 * separated), or null. A chat is on the server when its model is this provider's, or another provider's at the same
 * scheme, computer and port (the same server entered twice). `providerOf` gives the provider id of a chat's model.
 */
export function chatsCompactingOn(
  server: Pick<Provider, 'id' | 'address'>,
  providers: ReadonlyArray<Pick<Provider, 'id' | 'address'>>,
  compacting: ReadonlyArray<{ name: string; model: string | null }>,
  providerOf: (model: string) => string | null,
): string | null {
  const origin = serverOrigin(server.address);
  const same = new Set(
    providers
      .filter((p) => p.id === server.id || (origin !== null && serverOrigin(p.address) === origin))
      .map((p) => p.id),
  );
  same.add(server.id);
  const names = compacting
    .filter((s) => {
      const id = s.model ? providerOf(s.model) : null;
      return id !== null && same.has(id);
    })
    .map((s) => s.name);
  return names.length ? names.join(', ') : null;
}
