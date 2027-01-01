/**
 * Provider checks (PROVIDERS.md "Status", "What a provider offers", "Models"). Sink asks each provider the standard
 * addresses of the formats the user ticked, with the provider's key, and reports each address it asked and what
 * answered. No brand of server is named here: only the formats' standard paths.
 *
 * Keys: every address asked is built from the provider's own address, so the key only goes to that scheme, computer
 * and port; an extra numbers address on another computer is asked without the key. Redirects are never followed, so
 * a key never goes along one. Errors are the provider's own words, with the key removed.
 */
import {
  KNOWN_SERVERS,
  knownServer,
  holdsNumbers,
  numbersAddressOf,
  numbersFromText,
  passesModelPrefixes,
  saysError,
  withoutV1,
  type Provider,
  type ProviderAnswer,
  type ProviderCheck,
  type ProviderFormat,
  type ProviderModel,
  type ProviderStatus,
} from '@sink/shared';
import { reportedAbilities } from './provider-abilities.js';
import { containsKey, hideKey, keyMayGoTo, numbersKeyMayGoTo } from './provider-keys.js';
import { coreLink } from './two-boxes.js';

export { hideKey } from './provider-keys.js';

/**
 * Whether a server offers the Responses API, from its answer to an empty question: true, false, or null when the
 * answer doesn't say. A 400 or 422 means "offered, but the question was wrong" only when its body is a validation
 * error: a JSON object with an `error` (the OpenAI way) or a `detail` list (the usual Python servers' way). A web
 * proxy's 400 page, or an empty `{}`, says nothing (review A re-check, finding 16). A JSON error that isn't about
 * the question (a proxy's `{"error":"blocked"}`) can't be told apart without reading its words, which would be code
 * for one brand; it counts as offered.
 */
export function classifyResponsesProbeStatus(status: number, body = ''): boolean | null {
  if (status === 404 || status === 405 || status === 501) {
    return false;
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  // A success counts only as a JSON answer: a sign-in page or an empty answer says nothing (re-check 2, finding 16).
  // An empty object is an empty answer too (Qwen review N5; PROVIDERS.md: never shown as found).
  if (status >= 200 && status < 300) {
    return Object.keys(json).length > 0 ? true : null;
  }
  if (status === 400 || status === 422) {
    const { error, detail } = json as { error?: unknown; detail?: unknown };
    const hasError =
      (typeof error === 'string' && error.trim() !== '') ||
      (error !== null && typeof error === 'object' && Object.keys(error).length > 0);
    const hasDetail = Array.isArray(detail) && detail.length > 0;
    return hasError || hasDetail ? true : null;
  }
  return null;
}

export type ProviderFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    redirect: 'manual';
    signal: AbortSignal;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  /** The answer as it arrives, so Sink can stop reading a huge one; `text()` is used when there is none. */
  body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}>;

export interface ProviderCheckOptions {
  fetchImpl?: ProviderFetch;
  /** The key for a typed numbers address at another port of the server's computer, when the user chose one. */
  numbersKey?: string | null;
  /** Each question's time limit. */
  timeoutMs?: number;
  /** Each model-list page's time limit: a list can be slow while a machine behind the server wakes. */
  listTimeoutMs?: number;
  /** The whole check's time limit, all pages and questions together (review A, finding 13). */
  totalMs?: number;
  /** The most Sink reads of one answer. */
  maxBytes?: number;
  /** The most Sink reads in the whole check, and the most models it keeps. */
  maxTotalBytes?: number;
  maxModels?: number;
  now?: () => Date;
}

/** One check's limits: each question's time, the whole check's time (as a signal) and the size of one answer. */
export interface Limits {
  timeoutMs: number;
  /** A model-list page's time limit (LIST_TIMEOUT_MS). */
  listTimeoutMs: number;
  totalMs: number;
  maxBytes: number;
  /** Aborts when the whole check has taken `totalMs`. */
  total: AbortSignal;
  /** The provider's own address: a key goes only to its scheme, computer and port, checked on every question. */
  providerAddress: string;
  /** What the whole check may still read and keep, all answers together (review A re-check, finding 13). */
  budget: { bytes: number; models: number };
  /** The whole check's read limit, for the words when it stops one. */
  maxTotalBytes: number;
}

/** The headers without the key, for an address that isn't the provider's own. */
function withoutKeyHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!['authorization', 'x-api-key', 'x-goog-api-key'].includes(name.toLowerCase()))
      out[name] = value;
  }
  return out;
}

/** At most this many pages of one model list (a guard against a server that never says it is done). */
const MAX_PAGES = 50;
/** The whole check stops after this long, however many pages are left. */
const TOTAL_MS = 30_000;
/**
 * A model list's time: 20 seconds, as Sink allowed before step 10c (docs/history/REPLACED-DECISIONS.md, "Is LiteLLM
 * there?": a list is slow while a machine behind the server is off or waking). Other questions keep 5 seconds
 * (local-model recovery, PR 8, #1).
 */
const LIST_TIMEOUT_MS = 20_000;
/** The most Sink reads of one answer (a long model list with descriptions is a few MB). */
const MAX_BYTES = 16 * 1024 * 1024;
/** The most Sink reads in one check, all answers and pages together. */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** The most models Sink keeps from one check, all lists together (far more than any real provider offers). */
const MAX_MODELS = 20_000;
const ANTHROPIC_VERSION = '2023-06-01';

export type Reply = (
  | {
      kind: 'http';
      status: number;
      text: string;
      location: string | null;
      /** The answer's Link header: a `rel="next"` there says the list goes on (finding 14). */
      link?: string | null;
      /**
       * Sink stopped reading, and `text` is empty: the answer was bigger than one answer's limit, or than what the
       * whole check may still read.
       */
      tooBig?: 'answer' | 'check';
    }
  | { kind: 'network'; code: string; message: string }
) & {
  /** A model list, or the server's own address for a server with no format: what decides a key refusal. */
  main?: boolean;
};

// ---------------------------------------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------------------------------------

function trimmed(address: string): string {
  return address.trim().replace(/\/+$/, '');
}

function pathOf(address: string): string {
  try {
    return new URL(address).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Where the OpenAI-compatible paths start: the address, with /v1 added when it is only a computer and port. */
/** What the Responses API's answer is called in a check (Codex needs it). */
export const RESPONSES_API = 'Responses API (Codex)';

export function openAIBase(address: string): string {
  const a = trimmed(address);
  return pathOf(a) === '' ? `${a}/v1` : a;
}

/** Where the Google format's (the Gemini API's) paths start: its address, which holds the version (`…/v1beta`). */
export function googleBase(address: string): string {
  return trimmed(address);
}

/** Anthropic's model list: /v1/models after the address, or /models when the address already ends in /v1. */
export function anthropicModelsUrl(address: string): string {
  const a = trimmed(address);
  return /\/v1$/i.test(pathOf(a)) ? `${a}/models` : `${a}/v1/models`;
}

/**
 * The address a format's model list is read from, the one rule for it: what Sink keeps from a list belongs to this exact
 * address (review B third re-check, 36), so `/team/v1` and `/team` are two lists.
 */
export function modelListUrl(address: string, format: ProviderFormat): string {
  if (format === 'anthropic') return anthropicModelsUrl(address);
  if (format === 'ollama') return `${ollamaBase(address)}/api/tags`;
  // The Gemini API's address holds its version (`…/v1beta`); its list is right after it.
  if (format === 'google') return `${googleBase(address)}/models`;
  return `${openAIBase(address)}/models`;
}

/** Where an Ollama server's own paths start (/api/tags, /api/ps): the address without a trailing /v1. */
export function ollamaBase(address: string): string {
  return withoutV1(address);
}

function withQuery(url: string, params: Record<string, string>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

// ---------------------------------------------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------------------------------------------

function networkCode(err: unknown): string {
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
    return 'TIMEOUT';
  const cause = err instanceof Error ? (err as Error & { cause?: unknown }).cause : undefined;
  const code =
    (cause && typeof cause === 'object' && (cause as { code?: unknown }).code) ||
    (err && typeof err === 'object' && (err as { code?: unknown }).code);
  if (typeof code === 'string') return code;
  // Node's fetch refuses the ports the web's rules block (such as 9, 25 or 6000), without trying.
  const words = cause instanceof Error ? cause.message : '';
  return words === 'bad port' ? 'BAD_PORT' : 'UNKNOWN';
}

/**
 * What Sink asks a numbers address for: the standard Prometheus text first, as Prometheus itself does, else JSON. A
 * server that offers both (Basalt) then gives the short standard list, with descriptions, not its own page's data.
 */
export const NUMBERS_ACCEPT = 'text/plain;version=0.0.4, application/json;q=0.9, */*;q=0.5';

/**
 * Asks an own server for its numbers (LOCAL-MODELS.md "Local model servers"): the address the user typed, or the standard
 * `/metrics`. When none is typed and `/metrics` isn't offered, the addresses of the servers Sink knows are tried on the
 * same server, and count only when the answer is that server's (or it wants a key). One way for Server Stats and the
 * provider card's Live numbers line, so they never disagree. The key goes only to the server's own computer and port;
 * `numbersKey`, when the user chose one, to a typed numbers address at another port of that computer. `sent` is the key
 * that went along.
 */
export async function askNumbers(
  fetchImpl: ProviderFetch,
  provider: Pick<Provider, 'address' | 'stats'>,
  key: string | null,
  limits: Limits,
  numbersKey: string | null = null,
): Promise<{ url: string; reply: Reply; own: boolean; sent: string | null }> {
  const ask = async (url: string) => {
    const own = keyMayGoTo(url, provider.address);
    const elsewhere = !own && numbersKey !== null && numbersKeyMayGoTo(url, provider.address);
    const sent = own ? key : elsewhere ? numbersKey : null;
    const headers: Record<string, string> = {
      accept: NUMBERS_ACCEPT,
      ...(sent ? { authorization: `Bearer ${sent}` } : {}),
    };
    // askOnce lets a key go only to the address it is given for: here the numbers address itself.
    const allowed = elsewhere ? { ...limits, providerAddress: url } : limits;
    return { url, own, sent, reply: await askOnce(fetchImpl, url, headers, allowed) };
  };
  const first = await ask(numbersAddressOf(provider));
  if (provider.stats?.numbersAddress?.trim()) return first;
  if (first.reply.kind !== 'http' || first.reply.status !== 404) return first;
  for (const known of KNOWN_SERVERS) {
    if (!known.numbersPath) continue;
    const other = await ask(`${withoutV1(provider.address)}${known.numbersPath}`);
    if (other.reply.kind !== 'http') continue;
    const { status, text } = other.reply;
    if (status === 401 || status === 403) return other;
    if (status >= 200 && status < 300 && knownServer(numbersFromText(text)) === known) return other;
  }
  return first;
}

/**
 * Reads an answer up to one answer's limit and what the whole check may still read; says which limit stopped it
 * (the rest is never read). A connection cut or a deadline while reading throws: half an answer isn't an answer
 * (review A re-check, finding 13).
 */
async function readLimited(
  res: Awaited<ReturnType<ProviderFetch>>,
  limits: Limits,
): Promise<{ text: string } | { tooBig: 'answer' | 'check' }> {
  // Each piece is charged to the whole check as it arrives, so answers read at the same time share one limit and a
  // cut answer still counts what it read (review A re-check 2, finding 13). A limit says so apart from any text, so
  // an answer that is the word "answer" stays an answer (finding 25).
  let size = 0;
  const take = (bytes: number): 'answer' | 'check' | null => {
    size += bytes;
    if (size > limits.maxBytes) return 'answer';
    if (bytes > limits.budget.bytes) {
      limits.budget.bytes = 0;
      return 'check';
    }
    limits.budget.bytes -= bytes;
    return null;
  };
  if (!res.body) {
    const text = await res.text();
    const stop = take(Buffer.byteLength(text));
    return stop ? { tooBig: stop } : { text };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const stop = take(value.byteLength);
    if (stop) {
      await reader.cancel().catch(() => undefined);
      return { tooBig: stop };
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

export async function askOnce(
  fetchImpl: ProviderFetch,
  url: string,
  headers: Record<string, string>,
  limits: Limits,
  method = 'GET',
  body?: string,
): Promise<Reply> {
  if (limits.total.aborted) return { kind: 'network', code: 'CHECK_LIMIT', message: '' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  /** The answer, once it has started (its headers have come). */
  let res: Awaited<ReturnType<ProviderFetch>> | undefined;
  try {
    res = await fetchImpl(url, {
      method,
      // The last check before anything leaves (review A re-check, finding 22): the key only for the provider's own
      // scheme, computer and port, whatever built the address.
      headers: keyMayGoTo(url, limits.providerAddress) ? headers : withoutKeyHeaders(headers),
      ...(body !== undefined ? { body } : {}),
      redirect: 'manual',
      // Each question's own limit, and the whole check's.
      signal: AbortSignal.any([controller.signal, limits.total]),
    });
    const location = res.headers.get('location');
    const link = res.headers.get('link');
    const read = await readLimited(res, limits);
    if ('tooBig' in read)
      return { kind: 'http', status: res.status, text: '', location, tooBig: read.tooBig, link };
    return { kind: 'http', status: res.status, text: read.text, location, link };
  } catch (err) {
    // An error's status is its answer: what follows only explains it, so it counts also when that is cut short.
    if (res && res.status >= 300)
      return {
        kind: 'http',
        status: res.status,
        text: '',
        location: res.headers.get('location'),
        link: null,
      };
    const code = limits.total.aborted
      ? 'CHECK_LIMIT'
      : controller.signal.aborted
        ? res
          ? 'BODY_TIMEOUT'
          : 'TIMEOUT'
        : res
          ? 'BODY_CUT'
          : networkCode(err);
    return { kind: 'network', code, message: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export function parseJson(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** The provider's own words from an error answer, as one line of plain text, without the key. */
export function errorText(text: string, key: string | null): string {
  const json = parseJson(text);
  let words = text;
  if (json && typeof json === 'object') {
    const err = (json as { error?: unknown }).error;
    const message = (json as { message?: unknown }).message;
    const detail = (json as { detail?: unknown }).detail;
    if (typeof err === 'string') words = err;
    else if (
      err &&
      typeof err === 'object' &&
      typeof (err as { message?: unknown }).message === 'string'
    )
      words = (err as { message: string }).message;
    else if (typeof message === 'string') words = message;
    else if (typeof detail === 'string') words = detail;
    // An empty {} or [] holds no words.
    else if (Object.keys(json).length === 0) words = '';
  }
  return hideKey(words, key);
}

/** Why no connection could be made, in plain words; null for a code without words of its own. */
export function connectionWords(code: string): string | null {
  if (code === 'ECONNREFUSED') return 'The computer refused the connection on this port.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The computer name was not found.';
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'No route to the computer.';
  return null;
}

function networkDetail(code: string, limits: Limits): string {
  const connection = connectionWords(code);
  if (connection) return connection;
  if (code === 'TIMEOUT') return `No answer in ${Math.round(limits.timeoutMs / 1000)} seconds.`;
  if (code === 'BODY_TIMEOUT')
    return `The answer started but didn't finish in ${Math.round(limits.timeoutMs / 1000)} seconds.`;
  if (code === 'BODY_CUT') return 'The connection was cut partway through the answer.';
  if (code === 'CHECK_LIMIT')
    return `The check stopped: it took more than ${Math.round(limits.totalMs / 1000)} seconds in all.`;
  if (code === 'ECONNRESET') return 'The connection was cut.';
  if (code === 'BAD_PORT')
    return "Sink can't ask this port: the web's safety rules block it. Use another port.";
  if (code.startsWith('ERR_TLS') || code.includes('CERT')) return 'The secure connection failed.';
  return 'No answer.';
}

/**
 * In its own box, `localhost` is the box, where no model server runs. The owner means the computer Sink runs on, which
 * the box knows as host.docker.internal (compose.playground.yaml).
 */
function ownBoxHint(address: string): string | null {
  if (coreLink().internetPort === undefined || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (!/^(localhost|127(\.\d+){3}|\[::1\])$/.test(url.hostname)) return null;
  const port = url.port ? `:${url.port}` : '';
  return `In Docker, ${url.hostname} is Sink's own box. For a server on the same computer, use ${url.protocol}//host.docker.internal${port}.`;
}

/** A size in plain words: MB, or KB below one MB. */
const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${Math.round(bytes / 1024)} KB`;

/** An answer for the "what answered" list, from a reply that wasn't a usable one. */
export function failedAnswer(
  what: string,
  address: string,
  reply: Reply,
  key: string | null,
  limits: Limits,
): ProviderAnswer {
  if (reply.kind === 'network')
    return {
      what,
      address,
      result: 'no_answer',
      detail: ownBoxHint(address) ?? networkDetail(reply.code, limits),
    };
  if (reply.tooBig === 'answer')
    return {
      what,
      address,
      result: 'error',
      detail: `The answer is larger than ${sizeText(limits.maxBytes)}; Sink stopped reading it.`,
    };
  if (reply.tooBig === 'check')
    return {
      what,
      address,
      result: 'error',
      detail: `The check read more than ${sizeText(limits.maxTotalBytes)} in all; Sink stopped reading.`,
    };
  if (reply.status >= 300 && reply.status < 400) {
    const to = reply.location ? hideKey(reply.location, key) : 'another address';
    return {
      what,
      address,
      result: 'redirected',
      detail: `Sent on to ${to}. Sink doesn't follow it, so the key isn't sent there.`,
    };
  }
  const words = errorText(reply.text, key);
  if (reply.status === 401 || reply.status === 403)
    return { what, address, result: 'refused', detail: words || `Refused (${reply.status}).` };
  return {
    what,
    address,
    result: 'error',
    detail: words ? `${reply.status}: ${words}` : `Answered ${reply.status}.`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading model lists
// ---------------------------------------------------------------------------------------------------------------

function positiveInt(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** A context size from the fields servers commonly report (PROVIDERS.md: the number the provider reports). */
function contextOf(m: Record<string, unknown>): number | undefined {
  const meta = m.meta && typeof m.meta === 'object' ? (m.meta as Record<string, unknown>) : {};
  return (
    positiveInt(m.max_model_len) ??
    positiveInt(m.context_length) ??
    positiveInt(m.max_context_length) ??
    positiveInt(m.context_window) ??
    positiveInt(m.max_input_tokens) ??
    // The Gemini API's.
    positiveInt(m.inputTokenLimit) ??
    positiveInt(meta.n_ctx)
  );
}

/**
 * An output limit from the fields providers report as a real limit: OpenRouter's `top_provider`, and Anthropic's
 * `max_tokens` (the most a request may ask for). Elsewhere `max_tokens` is a server's default, not a limit (oMLX).
 */
function outputOf(m: Record<string, unknown>, format: ProviderFormat): number | undefined {
  const top =
    m.top_provider && typeof m.top_provider === 'object'
      ? (m.top_provider as Record<string, unknown>)
      : {};
  return (
    positiveInt(m.max_output_tokens) ??
    positiveInt(m.max_completion_tokens) ??
    positiveInt(top.max_completion_tokens) ??
    positiveInt(m.outputTokenLimit) ??
    (format === 'anthropic' ? positiveInt(m.max_tokens) : undefined)
  );
}

/**
 * The context size and output limit of each model in an OpenAI-compatible model list (`data`), by model id: what the
 * servers behind a gateway report (going public, step 5).
 */
export function listedLimits(
  json: unknown,
): Map<string, { contextWindow?: number; maxOutputTokens?: number }> {
  const out = new Map<string, { contextWindow?: number; maxOutputTokens?: number }>();
  for (const m of modelsOf(json, 'data', 'id', 'openai') ?? []) {
    out.set(m.id, {
      ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
      ...(m.maxOutputTokens ? { maxOutputTokens: m.maxOutputTokens } : {}),
    });
  }
  return out;
}

/** A model the provider reports as not a chat model, such as an embedding model, isn't offered for chat. */
function notChat(m: Record<string, unknown>): boolean {
  // The Gemini API lists what each model can do; one that can't hold a chat (`generateContent`) is not offered.
  const methods = m.supportedGenerationMethods;
  if (Array.isArray(methods) && !methods.includes('generateContent')) return true;
  // `mode` is LiteLLM's word and `model_type` oMLX's. A `mode` decides alone: `type` can mean something else beside it.
  const kinds = typeof m.mode === 'string' ? [m.mode] : [m.type, m.model_type];
  if (kinds.some((kind) => typeof kind === 'string' && isNotChatKind(kind))) return true;
  return typeof m.mode !== 'string' && noTextChat(m);
}

/**
 * Whether what a model takes in and gives out, as its list reports it, leaves no room for a chat: OpenRouter's
 * `architecture`, which llama-swap and llama.cpp report too. Only a plain answer counts, so that a model that can chat
 * never disappears: nothing but pictures, sound, video or numbers comes out, or nothing but sound goes in (speech to
 * text). llama-swap's `embeddings` and `reranker` marks count unless the list also says that text comes out.
 */
function noTextChat(m: Record<string, unknown>): boolean {
  const part = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const words = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  const architecture = part(m.architecture);
  const goesIn = words(architecture.input_modalities);
  const comesOut = words(architecture.output_modalities);
  if (comesOut.length > 0 && comesOut.every(isNotChatKind)) return true;
  if (goesIn.length > 0 && goesIn.every((kind) => kind === 'audio')) return true;
  const marks = part(m.capabilities);
  return comesOut.length === 0 && (marks.embeddings === true || marks.reranker === true);
}

/**
 * Whether a kind a provider names is one that can't hold a chat (PROVIDERS.md "Models"): one of the 12 non-chat kinds
 * LiteLLM names, a decision model, MarkItDown, or the same kind in another server's words. The kind is read whole, as words (`text-to-image`,
 * `textToImage` and `text2image` are the same), so one that merely holds such a word, as `chat_with_images` does,
 * stays offered, as does any kind Sink doesn't know (local-model recovery PR 10; GPT's review, 7, and re-check, D).
 */
function isNotChatKind(kind: string): boolean {
  const words = kind
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/([a-z])2([a-z])/g, '$1_to_$2')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_models?$/, '');
  return NOT_CHAT_KINDS.some((k) => k.test(words));
}

const NOT_CHAT_KINDS = [
  // Something other than text comes out: image_generation, video, audio_speech, text_to_image, image_to_video.
  /^(image|video|audio|speech|music)(_(generation|generator|editing|edits?|speech|synthesis))?$/,
  /_to_(images?|videos?|audio|speech|music|3d)$/,
  // audio_tts, audio_stt and audio_sts (speech to speech) are oMLX's words.
  /^(audio_)?(tts|sts)$/,
  /^voice_cloning$/,
  // Speech written down: audio_transcription, speech_to_text.
  // A bare `translation` is text in, text out: a chat kind (GPT's second re-check).
  /^(audio_|speech_)?transcriptions?$/,
  /^(audio|speech)_translations?$/,
  /^((audio|speech)_to_text|(automatic_)?speech_recognition|asr|(audio_)?stt)$/,
  // Numbers for search and sorting: embedding, text_embeddings, embed, rerank.
  /(^|_)embed(dings?|ders?)?$/,
  /(^|_)feature_extraction$/,
  /^sentence_similarity$/,
  /^(text_)?(rerank|reranker|reranking|ranking)$/,
  /^(ocr|moderations?|vector_stores?|search|batch|batches|files?)$/,
  // Picks one of the given answers (oMLX's decision, llama.cpp's decisions), or only turns a file into text (oMLX).
  /^(decisions?|markitdown)$/,
];

function modelsOf(
  json: unknown,
  listKey: 'data' | 'models',
  idKey: 'id' | 'name' | 'model',
  format: ProviderFormat,
): ProviderModel[] | null {
  if (!json || typeof json !== 'object') return null;
  const list = (json as Record<string, unknown>)[listKey];
  if (!Array.isArray(list)) return null;
  const out: ProviderModel[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const m = raw as Record<string, unknown>;
    const listedId = m[idKey] ?? m.id ?? m.name;
    // The Gemini API names a model `models/<id>`; harnesses and the user use the id alone.
    const id =
      typeof listedId === 'string' && format === 'google'
        ? listedId.replace(/^models\//, '')
        : listedId;
    if (typeof id !== 'string' || !id.trim() || notChat(m)) continue;
    const contextWindow = contextOf(m);
    const maxOutputTokens = outputOf(m, format);
    out.push({
      id: id.trim(),
      format,
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      ...reportedAbilities(m),
    });
  }
  return out;
}

interface ListResult {
  answer: ProviderAnswer;
  models: ProviderModel[];
  replies: Reply[];
  /** The first page's reply: it decides the status (review A re-check, finding 15). */
  first: Reply;
  /** What it says for the format's kept list. */
  outcome: ListOutcome;
}

/**
 * What reading a model list says for the last list Sink keeps, decided once, by the reply the reading ended with,
 * whichever page it was (local-model recovery, PR 9; GPT's review and re-check of it):
 * - `failed`: a passing failure, or a list Sink stopped reading, so nothing is known: the last list stays as it is.
 * - `refused`: the key isn't accepted: the last list is over, and nothing read before the refusal is kept.
 * - `answered`: any other answer: what it listed, which may be nothing, is the list now.
 */
export type ListOutcome = 'failed' | 'refused' | 'answered';

/** Passing: no whole answer in time, the server's own error (5xx), or "try again later" (408, 425, 429). */
function outcomeOf(end: Reply): ListOutcome {
  if (end.kind === 'network' || end.status >= 500 || [408, 425, 429].includes(end.status))
    return 'failed';
  if (end.status === 401 || end.status === 403) return 'refused';
  return end.tooBig && end.status < 300 ? 'failed' : 'answered';
}

/** Paging markers Sink doesn't read: when one is set, the list may go on (review A re-check, finding 14). */
const OTHER_PAGING = ['next', 'next_page', 'next_cursor', 'next_page_token', 'cursor'];

/** The name of another paging style's marker the answer sets, if any. */
function otherPaging(obj: Record<string, unknown>, depth = 0): string | null {
  for (const name of OTHER_PAGING) {
    const v = obj[name];
    if ((typeof v === 'string' && v) || (typeof v === 'number' && v)) return name;
    // A link written as an object, such as `links.next.href` (review A re-check 2, finding 14).
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const href = (v as { href?: unknown; url?: unknown }).href ?? (v as { url?: unknown }).url;
      if (typeof href === 'string' && href) return `${name}.href`;
    }
  }
  // Only one level down (links, pagination, meta), so a deeply nested answer can't run the check out of room.
  if (depth > 0) return null;
  for (const holder of ['links', 'pagination', 'meta']) {
    const h = obj[holder];
    if (h && typeof h === 'object' && !Array.isArray(h)) {
      const inner = otherPaging(h as Record<string, unknown>, depth + 1);
      if (inner) return `${holder}.${inner}`;
    }
  }
  return null;
}

/** True when an answer's Link header names a next page (the web's standard paging header). */
function linkSaysNext(link: string | null | undefined): boolean {
  return Boolean(link && /rel\s*=\s*"?([^"]*\s)?next(\s[^"]*)?"?/i.test(link));
}

/**
 * Reads a whole model list, page by page where the provider splits it (`has_more` with `last_id`, answered with
 * `after_id`, the Anthropic way; an OpenAI-compatible server that pages the same way is read the same way).
 * Only the first page decides the status; a later page that fails or isn't a list keeps the models read so far and
 * says the list may be incomplete, with the page it was.
 */
async function readList(
  fetchImpl: ProviderFetch,
  what: string,
  url: string,
  headers: Record<string, string>,
  format: ProviderFormat,
  listKey: 'data' | 'models',
  idKey: 'id' | 'name' | 'model',
  key: string | null,
  limits: Limits,
): Promise<ListResult> {
  // Each page of the list has the list's own, longer time (LIST_TIMEOUT_MS).
  const listLimits: Limits = { ...limits, timeoutMs: limits.listTimeoutMs };
  const models: ProviderModel[] = [];
  const replies: Reply[] = [];
  const markers = new Set<string>();
  let next = url;
  let first: Reply | null = null;
  /** Why the list may be incomplete (review A, finding 14); none when it was read to its end. */
  let cut: string | null = null;
  /** A later page that failed: its row, shown with what was read before it. */
  let failedLater: ProviderAnswer | null = null;
  let outcome: ListOutcome = 'answered';
  let pages = 0;
  for (let page = 0; ; page += 1) {
    if (page === MAX_PAGES) {
      cut = `Sink stopped after ${MAX_PAGES} pages; the provider says there are more.`;
      break;
    }
    const reply: Reply = {
      ...(await askOnce(fetchImpl, next, headers, listLimits)),
      main: page === 0,
    };
    replies.push(reply);
    first ??= reply;
    pages = page + 1;
    // The page asked, as it may be shown: a next-page marker from the provider could hold the key.
    const shown = hideKey(next, key);
    if (reply.kind !== 'http' || reply.status < 200 || reply.status >= 300 || reply.tooBig) {
      const failed = failedAnswer(what, shown, reply, key, listLimits);
      outcome = outcomeOf(reply);
      if (page === 0) return { answer: failed, models, replies, first: reply, outcome };
      failedLater = failed;
      break;
    }
    const json = parseJson(reply.text);
    // The page's words are no longer needed: only its status counts from here (a long list is never held twice).
    reply.text = '';
    const found = modelsOf(json, listKey, idKey, format);
    if (!found) {
      const notList: ProviderAnswer = {
        what,
        address: shown,
        result: 'error',
        detail: 'The answer is not a model list.',
      };
      if (page === 0) return { answer: notList, models, replies, first: reply, outcome };
      failedLater = notList;
      break;
    }
    // One model at a time, never one huge spread, and no more than the check may keep.
    for (const m of found) {
      if (listLimits.budget.models <= 0) {
        cut = `Sink stopped after ${models.length} models; the check keeps no more.`;
        break;
      }
      models.push(m);
      listLimits.budget.models -= 1;
    }
    if (cut) break;
    const obj = json as Record<string, unknown>;
    // Google's standard paging (its API rule AIP-158): `nextPageToken`, answered with `pageToken`.
    const token =
      typeof obj.nextPageToken === 'string' && obj.nextPageToken ? obj.nextPageToken : null;
    if (token) {
      if (markers.has(token)) {
        cut = 'The provider gave the same next page twice; Sink stopped there.';
        break;
      }
      markers.add(token);
      next = withQuery(url, { pageToken: token });
      continue;
    }
    if (obj.has_more !== true) {
      const other = linkSaysNext(reply.link) ? 'Link: rel="next"' : otherPaging(obj);
      if (other)
        cut = `The provider points to more models in a way Sink can't read ("${other}"), so there may be more.`;
      break;
    }
    const lastId = typeof obj.last_id === 'string' && obj.last_id ? obj.last_id : null;
    if (!lastId) {
      cut = 'The provider says there are more models, but not where the next page starts.';
      break;
    }
    if (markers.has(lastId)) {
      cut = 'The provider gave the same next page twice; Sink stopped there.';
      break;
    }
    markers.add(lastId);
    next = withQuery(url, { after_id: lastId, limit: '1000' });
  }
  const read =
    pages > 1 ? `Read ${models.length} models from ${pages} pages` : `Read ${models.length} models`;
  if (failedLater)
    return {
      // The models read are real; the row says the list may be incomplete and which page failed, the same for every
      // reason a later page stops (review A re-check, finding 14).
      answer: {
        ...failedLater,
        address: url,
        result: models.length ? 'found' : failedLater.result,
        detail:
          `${read}, then the page at ${failedLater.address} failed, so the list may be incomplete: ${failedLater.detail ?? ''}`.trim(),
      },
      models,
      replies,
      first: first as Reply,
      outcome,
    };
  return {
    answer: {
      what,
      address: url,
      result: models.length ? 'found' : 'not_reported',
      ...(cut
        ? { detail: `${read}; the list may be incomplete. ${cut}` }
        : pages > 1
          ? { detail: `${read}.` }
          : models.length
            ? {}
            : { detail: 'The list is empty.' }),
    },
    models,
    replies,
    first: first as Reply,
    outcome,
  };
}

function contextAnswer(what: string, address: string, models: ProviderModel[]): ProviderAnswer {
  const sized = models.filter((m) => m.contextWindow).length;
  return sized
    ? { what, address, result: 'found', detail: `${sized} of ${models.length} models.` }
    : { what, address, result: 'not_reported' };
}

// ---------------------------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------------------------

/** What one part of a check found. */
interface Job {
  answers: ProviderAnswer[];
  models: ProviderModel[];
  /** The format whose model list this job read whole or in part (its list's answer is "found"). */
  listed?: ProviderFormat;
  replies: Reply[];
  /** The replies that decide the status (each model list's first page, or the server itself), with their rows. */
  decides?: Decider[];
  /** Its model list answered with the key, and also without one: the list says nothing about the key. */
  openWithoutKey?: boolean;
  /** The Responses API answered "wrong key" (401). */
  refusedKey?: boolean;
  /** What its model list says for the format's kept list. */
  outcome?: { format: ProviderFormat; is: ListOutcome };
}

/** What a check says when every model list it read answers without a key too (owner's choice, Mac test 2026-12-14). */
export const KEY_NOT_TESTED =
  'This server lists its models without a key, so the list says nothing about the key. It is checked when a chat starts.';

interface Decider {
  reply: Reply;
  answer: ProviderAnswer;
}

type HttpReply = Extract<Reply, { kind: 'http' }>;
const isHttp = (r: Reply): r is HttpReply => r.kind === 'http';
/** Only 401: a 403 can also mean that the key may not use this one thing. */
const isKeyRefusal = (r: Reply) => isHttp(r) && r.status === 401;
const refused = (r: Reply) => isHttp(r) && (r.status === 401 || r.status === 403);

/**
 * Own servers: Online, Offline, Not running, Key refused. Cloud: Connected, Key not valid, Out of credit, Rate
 * limited, Can't reach. Either says Key missing when it refuses and Sink has no key to send. Only the main replies decide (each model list's first page, or the server itself); a
 * later page or a side question keeps its own row (review A re-check, finding 15).
 */
export function statusFrom(
  type: Provider['type'],
  replies: Reply[],
  hasKey: boolean,
): ProviderStatus {
  const http = replies.filter(isHttp);
  const main = replies.filter((r) => r.main);
  const mainHttp = main.filter(isHttp);
  if (type === 'own') {
    // Any model list that refuses the key is a refused key, even when another format's list takes it: a harness
    // using that format would be refused. Only a model list (or the server itself) speaks for the key: a refused
    // /metrics alone doesn't (review A re-check 2, finding 15).
    if (mainHttp.some(refused)) return hasKey ? 'key_refused' : 'key_missing';
    if (http.length) return 'online';
    return replies.some((r) => r.kind === 'network' && r.code === 'ECONNREFUSED')
      ? 'not_running'
      : 'offline';
  }
  if (!http.length) return 'cant_reach';
  // The provider answered, but its model list didn't: reachable, and nothing is known about the key.
  if (!mainHttp.length) return 'connected';
  const decides = mainHttp;
  if (decides.some(refused)) return hasKey ? 'key_not_valid' : 'key_missing';
  if (decides.some((r) => r.status === 402)) return 'out_of_credit';
  if (decides.some((r) => r.status === 429)) return 'rate_limited';
  return 'connected';
}

/**
 * The provider's error message shown next to the status: the words of the reply that decided it, then any other
 * main reply that failed, then the first other answer that failed. When a cloud model list answers with an error
 * that says nothing clear about the key (such as a 400), the message says so next to the provider's words.
 */
function messageOf(
  type: Provider['type'],
  status: ProviderStatus,
  decides: Decider[],
  answers: ProviderAnswer[],
): string | undefined {
  const failed = (a: ProviderAnswer) =>
    a.result !== 'found' && a.result !== 'not_reported' && Boolean(a.detail);
  const match: Partial<Record<ProviderStatus, (r: Reply) => boolean>> = {
    key_refused: refused,
    key_not_valid: refused,
    key_missing: refused,
    out_of_credit: (r) => isHttp(r) && r.status === 402,
    rate_limited: (r) => isHttp(r) && r.status === 429,
  };
  const deciding = match[status] ? decides.find((d) => match[status]!(d.reply)) : undefined;
  if (deciding?.answer.detail) return deciding.answer.detail;
  // A main reply that failed, or that answered with a 4xx and words (a server without formats).
  const mainFailed = decides.find(
    (d) =>
      failed(d.answer) || (isHttp(d.reply) && d.reply.status >= 400 && Boolean(d.answer.detail)),
  );
  if (mainFailed) {
    const r = mainFailed.reply;
    const unclear =
      type === 'cloud' && status === 'connected' && isHttp(r) && r.status >= 400 && r.status < 500;
    return unclear
      ? `${mainFailed.answer.detail} (This answer doesn't say whether the key works.)`
      : mainFailed.answer.detail;
  }
  return answers.find(failed)?.detail;
}

export async function checkProvider(
  provider: Provider,
  key: string | null,
  opts: ProviderCheckOptions = {},
): Promise<ProviderCheck> {
  return (await checkProviderListed(provider, key, opts)).check;
}

/** One check's limits, from its options (the defaults where left out). */
export function checkLimits(providerAddress: string, opts: ProviderCheckOptions = {}): Limits {
  const totalMs = opts.totalMs ?? TOTAL_MS;
  return {
    timeoutMs: opts.timeoutMs ?? 5000,
    listTimeoutMs: opts.listTimeoutMs ?? LIST_TIMEOUT_MS,
    totalMs,
    maxBytes: opts.maxBytes ?? MAX_BYTES,
    total: AbortSignal.timeout(totalMs),
    providerAddress,
    budget: {
      bytes: opts.maxTotalBytes ?? MAX_TOTAL_BYTES,
      models: opts.maxModels ?? MAX_MODELS,
    },
    maxTotalBytes: opts.maxTotalBytes ?? MAX_TOTAL_BYTES,
  };
}

/** A provider's check, with each format's model list as read (a format whose list couldn't be read is left out). */
export async function checkProviderListed(
  provider: Provider,
  key: string | null,
  opts: ProviderCheckOptions = {},
): Promise<{
  check: ProviderCheck;
  listed: Partial<Record<ProviderFormat, ProviderModel[]>>;
  /** What each format's model list says for its kept list. */
  outcomes?: Partial<Record<ProviderFormat, ListOutcome>>;
}> {
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as ProviderFetch);
  const limits = checkLimits(provider.address, opts);
  const now = opts.now ?? (() => new Date());
  const json = { accept: 'application/json' };
  const bearer: Record<string, string> = key ? { ...json, authorization: `Bearer ${key}` } : json;

  const jobs: Array<Promise<Job>> = [];

  /**
   * A model list that answered with the key is asked once more without it. When it answers then too, the list can't
   * tell a wrong key from a right one (NVIDIA's is open to everyone): the check says so, the same way for every
   * server. Nothing is asked without a key when there is no key.
   */
  const keyless = async (
    list: { answer: ProviderAnswer },
    url: string,
    headers: Record<string, string>,
    listKey: 'data' | 'models',
    idKey: 'id' | 'name',
    format: ProviderFormat,
  ): Promise<{ openWithoutKey?: true; answer?: ProviderAnswer }> => {
    if (!key || list.answer.result !== 'found') return {};
    const reply = await askOnce(fetchImpl, url, withoutKeyHeaders(headers), limits);
    const open =
      reply.kind === 'http' &&
      reply.status >= 200 &&
      reply.status < 300 &&
      !reply.tooBig &&
      modelsOf(parseJson(reply.text), listKey, idKey, format) !== null;
    if (!open) return {};
    return {
      openWithoutKey: true,
      answer: {
        what: 'Key',
        address: url,
        result: 'not_reported',
        detail: 'The model list answers without a key too: the key is checked when a chat starts.',
      },
    };
  };

  if (provider.formats.includes('openai')) {
    const base = openAIBase(provider.address);
    jobs.push(
      (async () => {
        const list = await readList(
          fetchImpl,
          'Model list (OpenAI-compatible)',
          modelListUrl(provider.address, 'openai'),
          bearer,
          'openai',
          'data',
          'id',
          key,
          limits,
        );
        const answers = [list.answer];
        if (list.answer.result === 'found')
          answers.push(
            contextAnswer('Context sizes (OpenAI-compatible)', `${base}/models`, list.models),
          );
        const url = modelListUrl(provider.address, 'openai');
        const open = await keyless(list, url, bearer, 'data', 'id', 'openai');
        if (open.answer) answers.push(open.answer);
        return {
          answers,
          models: list.models,
          replies: list.replies,
          decides: [{ reply: list.first, answer: list.answer }],
          ...(list.answer.result === 'found' ? { listed: 'openai' as const } : {}),
          outcome: { format: 'openai' as const, is: list.outcome },
          ...(open.openWithoutKey ? { openWithoutKey: true } : {}),
        };
      })(),
      (async () => {
        const url = `${base}/responses`;
        const reply = await askOnce(
          fetchImpl,
          url,
          { ...bearer, 'content-type': 'application/json' },
          limits,
          'POST',
          '{}',
        );
        let answer: ProviderAnswer;
        if (reply.kind === 'http' && !(reply.status >= 300 && reply.status < 400)) {
          // A 400 or 422 means "offered, but the empty question was wrong" only when it is a validation error: a web
          // proxy in front of the server answers 400 too (review A, finding 16, and its re-check).
          const offered = reply.tooBig
            ? null
            : classifyResponsesProbeStatus(reply.status, reply.text);
          answer =
            offered === true
              ? { what: RESPONSES_API, address: url, result: 'found' }
              : offered === false
                ? {
                    what: RESPONSES_API,
                    address: url,
                    result: 'not_reported',
                    detail: `Answered ${reply.status}: not offered.`,
                  }
                : (reply.status === 400 || reply.status === 422) && !reply.tooBig
                  ? {
                      what: RESPONSES_API,
                      address: url,
                      result: 'not_reported',
                      detail:
                        `Answered ${reply.status}, which doesn't say whether it is offered. ${errorText(reply.text, key)}`.trim(),
                    }
                  : failedAnswer(RESPONSES_API, url, reply, key, limits);
        } else answer = failedAnswer(RESPONSES_API, url, reply, key, limits);
        return { answers: [answer], models: [], replies: [reply], refusedKey: isKeyRefusal(reply) };
      })(),
    );
  }

  if (provider.formats.includes('anthropic')) {
    const url = modelListUrl(provider.address, 'anthropic');
    const headers: Record<string, string> = { ...json, 'anthropic-version': ANTHROPIC_VERSION };
    if (key) headers['x-api-key'] = key;
    jobs.push(
      (async () => {
        const list = await readList(
          fetchImpl,
          'Model list (Anthropic)',
          url,
          headers,
          'anthropic',
          'data',
          'id',
          key,
          limits,
        );
        const answers = [list.answer];
        if (list.answer.result === 'found')
          answers.push(contextAnswer('Context sizes (Anthropic)', url, list.models));
        const open = await keyless(list, url, headers, 'data', 'id', 'anthropic');
        if (open.answer) answers.push(open.answer);
        return {
          answers,
          models: list.models,
          replies: list.replies,
          decides: [{ reply: list.first, answer: list.answer }],
          ...(list.answer.result === 'found' ? { listed: 'anthropic' as const } : {}),
          outcome: { format: 'anthropic' as const, is: list.outcome },
          ...(open.openWithoutKey ? { openWithoutKey: true } : {}),
        };
      })(),
    );
  }

  if (provider.formats.includes('google')) {
    // The Gemini API sends the key in its own header, the way Google's own tools do.
    const url = modelListUrl(provider.address, 'google');
    const headers: Record<string, string> = key ? { ...json, 'x-goog-api-key': key } : json;
    jobs.push(
      (async () => {
        const list = await readList(
          fetchImpl,
          'Model list (Google)',
          url,
          headers,
          'google',
          'models',
          'name',
          key,
          limits,
        );
        const answers = [list.answer];
        if (list.answer.result === 'found')
          answers.push(contextAnswer('Context sizes (Google)', url, list.models));
        const open = await keyless(list, url, headers, 'models', 'name', 'google');
        if (open.answer) answers.push(open.answer);
        return {
          answers,
          models: list.models,
          replies: list.replies,
          decides: [{ reply: list.first, answer: list.answer }],
          ...(list.answer.result === 'found' ? { listed: 'google' as const } : {}),
          outcome: { format: 'google' as const, is: list.outcome },
          ...(open.openWithoutKey ? { openWithoutKey: true } : {}),
        };
      })(),
    );
  }

  if (provider.formats.includes('ollama')) {
    const base = ollamaBase(provider.address);
    jobs.push(
      (async () => {
        const list = await readList(
          fetchImpl,
          'Model list (Ollama)',
          modelListUrl(provider.address, 'ollama'),
          bearer,
          'ollama',
          'models',
          'name',
          key,
          limits,
        );
        const psUrl = `${base}/api/ps`;
        const ps = await askOnce(fetchImpl, psUrl, bearer, limits);
        const loaded =
          ps.kind === 'http' && ps.status >= 200 && ps.status < 300
            ? (modelsOf(parseJson(ps.text), 'models', 'name', 'ollama')?.filter(
                (m) => !containsKey(m.id, key),
              ) ?? null)
            : null;
        // /api/ps reports the context size of each loaded model.
        for (const m of loaded ?? []) {
          const listed = list.models.find((x) => x.id === m.id);
          if (listed && m.contextWindow) listed.contextWindow = m.contextWindow;
        }
        const answers = [list.answer];
        answers.push(
          loaded
            ? {
                what: 'Loaded models (Ollama)',
                address: psUrl,
                result: loaded.length ? 'found' : 'not_reported',
                ...(loaded.length
                  ? { detail: loaded.map((m) => m.id).join(', ') }
                  : { detail: 'None loaded.' }),
              }
            : failedAnswer('Loaded models (Ollama)', psUrl, ps, key, limits),
        );
        if (list.answer.result === 'found')
          answers.push(contextAnswer('Context sizes (Ollama)', psUrl, list.models));
        const open = await keyless(
          list,
          modelListUrl(provider.address, 'ollama'),
          bearer,
          'models',
          'name',
          'ollama',
        );
        if (open.answer) answers.push(open.answer);
        return {
          answers,
          models: list.models,
          replies: [...list.replies, ps],
          decides: [{ reply: list.first, answer: list.answer }],
          ...(list.answer.result === 'found' ? { listed: 'ollama' as const } : {}),
          outcome: { format: 'ollama' as const, is: list.outcome },
          ...(open.openWithoutKey ? { openWithoutKey: true } : {}),
        };
      })(),
    );
  }

  if (provider.type === 'own') {
    // Live numbers, asked only for a server with Server Stats on (LOCAL-MODELS.md): the same address and the same
    // reading as Server Stats (numbersAddressOf, numbersFromText), so this line and the Panel never disagree.
    if (provider.stats) {
      jobs.push(
        (async () => {
          const {
            url: numbers,
            reply,
            own: sameOrigin,
            sent,
          } = await askNumbers(fetchImpl, provider, key, limits, opts.numbersKey);
          let answer: ProviderAnswer;
          if (reply.kind === 'http' && reply.status >= 200 && reply.status < 300) {
            const parsed = parseJson(reply.text);
            // An answer that says "error" is no numbers, whatever its HTTP status (review A re-check, finding 16).
            const error = parsed !== undefined && saysError(parsed);
            // Numbers are a Prometheus text with a sample, or JSON that holds a number; words alone, or an empty {} or
            // [], are no numbers (review A re-check 2, finding 16).
            const found = !error && holdsNumbers(numbersFromText(reply.text));
            answer = found
              ? { what: 'Live numbers', address: numbers, result: 'found' }
              : error
                ? {
                    what: 'Live numbers',
                    address: numbers,
                    result: 'error',
                    detail: `${reply.status}: ${errorText(reply.text, sent)}`,
                  }
                : {
                    what: 'Live numbers',
                    address: numbers,
                    result: 'not_reported',
                    detail: 'The answer has no numbers Sink can read.',
                  };
          } else if (reply.kind === 'http' && reply.status === 404)
            answer = {
              what: 'Live numbers',
              address: numbers,
              result: 'not_reported',
              detail: 'Not offered (404).',
            };
          else answer = failedAnswer('Live numbers', numbers, reply, sent, limits);
          // A numbers address on another computer says nothing about this provider's status.
          return { answers: [answer], models: [], replies: sameOrigin ? [reply] : [] };
        })(),
      );
    }
    if (provider.formats.length === 0) {
      // An own server only for Server Stats: whether the server answers at its address.
      const url = trimmed(provider.address);
      jobs.push(
        (async () => {
          const reply: Reply = {
            ...(await askOnce(fetchImpl, url, bearer, limits)),
            main: true,
          };
          // The server answers at its address: any answer but a refusal, a redirect or a server error (review A,
          // finding 16: those get the same words as every other address).
          const answered =
            reply.kind === 'http' &&
            !reply.tooBig &&
            reply.status < 500 &&
            !(reply.status >= 300 && reply.status < 400) &&
            reply.status !== 401 &&
            reply.status !== 403;
          // A 4xx answer still says the server runs; its own words show with it (review A re-check, finding 16).
          const words =
            answered && reply.kind === 'http' && reply.status >= 400
              ? errorText(reply.text, key)
              : '';
          const answer: ProviderAnswer = answered
            ? {
                what: 'Server',
                address: url,
                result: 'found',
                detail: words ? `Answered ${reply.status}: ${words}` : `Answered ${reply.status}.`,
              }
            : failedAnswer('Server', url, reply, key, limits);
          return { answers: [answer], models: [], replies: [reply], decides: [{ reply, answer }] };
        })(),
      );
    }
  }

  const done = await Promise.all(jobs);
  const answers = done.flatMap((d) => d.answers);
  const decides = done.flatMap((d) => d.decides ?? []);
  const replies = done.flatMap((d) => d.replies);
  // Each format whose list was read, with its models as the provider gave them (kept for when it can't be reached).
  const listed: Partial<Record<ProviderFormat, ProviderModel[]>> = {};
  for (const d of done) {
    if (!d.listed) continue;
    listed[d.listed] = d.models.filter((m) => m.format === d.listed && !containsKey(m.id, key));
  }
  const models = chatModels(
    provider,
    done.flatMap((d) => d.models),
    key,
  );
  const read = done.filter((d) => d.listed);
  const openLists = read.length > 0 && read.every((d) => d.openWithoutKey);
  // The list said nothing about the key, but the Responses API refused it. Some servers answer every address they don't
  // have that way, so the address chats use is asked too, with an empty question that no model can answer (no tokens).
  // Only when that refuses the key as well is the key refused.
  if (openLists && done.some((d) => d.refusedKey)) {
    const url = `${openAIBase(provider.address)}/chat/completions`;
    const reply = await askOnce(
      fetchImpl,
      url,
      { ...bearer, 'content-type': 'application/json' },
      limits,
      'POST',
      '{}',
    );
    if (isKeyRefusal(reply)) {
      const answer = failedAnswer('Key', url, reply, key, limits);
      const open = answers.findIndex((a) => a.what === 'Key' && a.result === 'not_reported');
      answers.splice(open, 1, answer);
      decides.unshift({ reply, answer });
      replies.push({ ...reply, main: true });
    }
  }
  const status = statusFrom(provider.type, replies, Boolean(key));
  // PROVIDERS.md: a provider's error message shows next to its status, also when it answers (a 400 on a bad key).
  // Only for a provider that otherwise works: a refused key or another problem was found some other way, and says so.
  const keyNotTested = (status === 'connected' || status === 'online') && openLists;
  const message =
    [messageOf(provider.type, status, decides, answers), keyNotTested ? KEY_NOT_TESTED : '']
      .filter(Boolean)
      .join('\n') || undefined;
  return {
    check: {
      providerId: provider.id,
      status,
      ...(message ? { message } : {}),
      answers,
      models,
      checkedAt: now().toISOString(),
    },
    listed,
    outcomes: Object.fromEntries(
      done.flatMap((d) => (d.outcome ? [[d.outcome.format, d.outcome.is]] : [])),
    ),
  };
}

/**
 * The models a provider offers from what its lists gave (PROVIDERS.md "Models"): each format's **Only models starting
 * with** filter, no doubles, nothing that holds the key, then the models added by name.
 */
export function chatModels(
  provider: Provider,
  fromLists: readonly ProviderModel[],
  key: string | null,
): ProviderModel[] {
  const models: ProviderModel[] = [];
  const seen = new Set<string>();
  for (const m of fromLists) {
    // A model name that holds the key never reaches the browser (the key shows only with Show key).
    if (containsKey(m.id, key)) continue;
    if (!provider.formats.includes(m.format)) continue;
    if (!passesModelPrefixes(provider.modelPrefixes, m.format, m.id)) continue;
    const id = `${m.format}\n${m.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({ ...m });
  }
  // Add model by name: each harness format of the provider, unless the list already has it.
  for (const name of provider.manualModels ?? []) {
    for (const format of provider.formats.filter((f) => f !== 'ollama')) {
      const id = `${format}\n${name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      models.push({ id: name, format, byName: true });
    }
  }
  return models;
}
