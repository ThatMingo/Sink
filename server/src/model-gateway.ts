// The model gateway (M3; SINK-ARCHITECTURE.md section 6, docs/WORK/M3-PLAN.md): the one door through which every
// harness reaches a model. A harness gets a pass made for its program instead of a provider's key; the gateway checks
// the pass, finds the provider, adds the provider's real key and passes the request on, streaming the answer back as
// it comes. Keys never leave Core.
//
// The architecture's rules (section 6.1b): only the provider's saved address; only model calls (rule 2); only models
// the provider offers in Sink (rule 3); the key only to the provider's own address (rule 4); no redirects (rule 5); an
// allow list of headers going out (rule 6); an allow list of headers coming back, and the key removed from every answer,
// errors and streams alike (rule 7, review M3 finding 2); a size limit (rule 8). The last yes or no is made for each
// call right before it is sent: the provider as it is then, one Sink may contact, the exact model name (review M3,
// findings 3 and 14). A pass is taken only where its format puts a key, and never sent on (finding 13).
//
// Two ways in:
// - `/gw/p/<provider id>/<format>/…`: the harness names the provider in its address (Pi, dsh, Codex, added harnesses:
//   one address per provider in their settings). The pass must allow that provider.
// - `/gw/models/anthropic/…`: Claude Code's one address. The model it asks for picks the provider (its roles can each
//   be another provider's model, the owner's M3 requirement). A name that isn't one of the program's models goes to
//   Anthropic as sent, with Claude Code's own login, only when the pass allows it and the request carries that login.
//   Sink passes those on unchanged and never keeps or shows the login; the sign-in itself never comes here.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { type HarnessFormat, withoutV1 } from '@sink/shared';
import { connectionWords, googleBase, openAIBase } from './provider-checks.js';
import { patientFetch } from './patient-fetch.js';
import { hidePasses, keyMayGoTo, keyScrubber, removeKey } from './provider-keys.js';
import { SignOfLife } from './sign-of-life.js';
import { coreLink } from './two-boxes.js';

/** What the gateway needs of a provider: read fresh for each request, so a changed key or address counts at once. */
export interface GatewayProvider {
  id: string;
  name: string;
  address: string;
  key: string | null;
  /** The models it offers in Sink per format (its checked list plus models added by name): the only ones asked for. */
  models: Partial<Record<HarnessFormat, ReadonlyArray<{ name: string }>>>;
  /** Sink's last check couldn't reach it. A call is still tried (it may be back), but a failed one is final. */
  offline?: boolean;
  /** Its models are local ones (PROVIDERS.md, "Local models"): they may be silent for many minutes. */
  localModels?: boolean;
}

/** One model a harness may ask for on the Anthropic face, and where it goes. */
export interface GatewayModelRoute {
  providerId: string;
  /** The provider's own name for the model (the harness may ask under another name, see `routes`). */
  model: string;
  /** What the harness uses it for, in the user's words ("this chat's model", "the Haiku role"), for error messages. */
  usedFor?: readonly string[];
}

/** What a pass allows. */
export interface GatewayGrant {
  /** For the log only: whose pass it is (never the pass itself). */
  label: string;
  /**
   * Providers the holder may address by path, `/gw/p/<id>/<format>/…`: these, or every provider in Settings →
   * Providers (`'all'`, for a harness that may switch between them at any time), in the given formats only.
   */
  providers?: readonly string[] | 'all';
  /** The formats the holder may use by path. */
  formats?: readonly HarnessFormat[];
  /** Model names the holder may ask for on the Anthropic face, each to its provider and model. */
  anthropicRoutes?: Readonly<Record<string, GatewayModelRoute>>;
  /**
   * Any other request on the Anthropic face goes to Anthropic unchanged, login included, when it carries the
   * harness's own login (Claude Code's subscription). Never to any other provider.
   */
  anthropicLogin?: boolean;
}

export interface IssuedPass {
  pass: string;
  /** Ends the pass at once; requests under way are stopped. Safe to call more than once. */
  revoke(): void;
}

export interface ModelGatewayOptions {
  /** The providers of Settings → Providers, with their keys, as they are now. */
  providers: () => readonly GatewayProvider[];
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Where Claude Code's own login goes. Tests only: a stand-in. */
  anthropicAddress?: string;
  /** Tests only. */
  fetchImpl?: typeof fetch;
  /** Tests only: the silence after which a harness gets a sign of life (sign-of-life.ts). */
  quietMs?: number;
  /** The most a request body may hold (images make Claude Code's requests big). */
  maxBodyBytes?: number;
}

/** The header Claude Code sends the pass in (ANTHROPIC_CUSTOM_HEADERS), next to its own login. */
export const PASS_HEADER = 'x-sink-pass';
const PASS_PREFIX = 'sink-pass-';
const DEFAULT_ANTHROPIC = 'https://api.anthropic.com';
const DEFAULT_MAX_BODY = 128 * 1024 * 1024;
const KEY_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'];

/** The most of a provider's error answer that is read and passed on (review M3, finding 15). */
const MAX_ERROR_BYTES = 256 * 1024;
/** The only headers that go on to a provider (architecture 6.1b, rule 6); the key is added after. */
const ALLOWED_OUT = new Set([
  'content-type',
  'accept',
  'user-agent',
  'anthropic-version',
  'anthropic-beta',
  'openai-beta',
]);
const allowedOut = (name: string) => ALLOWED_OUT.has(name) || name.startsWith('x-stainless-');
/** Headers that belong to one connection, or that Sink sets itself (for Claude Code's login, passed on as sent). */
const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  // Sink unpacks the answer itself (patient-fetch.ts), so the harness gets it unpacked.
  'accept-encoding',
  PASS_HEADER,
]);
const ANSWER_DROP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  'set-cookie',
  'www-authenticate',
]);
/**
 * The only headers of a provider's answer that go back to the harness (review M3, finding 2): what a harness reads
 * (the kind of answer, when to try again, the request's id for a bug report, the limits), each without the key. The
 * same rule as for the headers going out (rule 6): a list of what may pass, never of what may not.
 */
const ALLOWED_BACK = new Set([
  'content-type',
  'cache-control',
  'retry-after',
  'retry-after-ms',
  'x-should-retry',
  'request-id',
  'x-request-id',
  'x-reasoning-included',
]);
const allowedBack = (name: string) =>
  ALLOWED_BACK.has(name) ||
  name.startsWith('openai-') ||
  name.startsWith('anthropic-ratelimit-') ||
  name.startsWith('x-ratelimit-');

/**
 * The model calls of each format (architecture 6.1b, rule 2), as paths after the format's base address. Everything
 * else (accounts, files, batches, LiteLLM's `/key/generate`) is refused. Google's model is in its path.
 */
const MODEL_CALLS: Record<HarnessFormat, ReadonlyArray<{ method: string; path: RegExp }>> = {
  openai: [
    {
      method: 'POST',
      path: /^\/(chat\/completions|responses|responses\/compact|completions|embeddings)$/,
    },
    { method: 'GET', path: /^\/models$/ },
  ],
  anthropic: [
    { method: 'POST', path: /^\/v1\/messages(\/count_tokens)?$/ },
    { method: 'GET', path: /^\/v1\/models$/ },
  ],
  google: [
    { method: 'GET', path: /^\/models$/ },
    {
      method: 'POST',
      path: /^\/models\/[^/:]+:(generateContent|streamGenerateContent|countTokens|embedContent)$/,
    },
  ],
};

/** The model a call names: Google's in its path, the others' in the body. */
function modelOfCall(
  face: Face,
  rest: string,
  json: Record<string, unknown> | null,
): string | null {
  if (face === 'google') {
    const m = /^\/models\/([^/:]+):/.exec(rest);
    return m ? decodeURIComponent(m[1]) : null;
  }
  return typeof json?.model === 'string' ? json.model : null;
}

/** Whether a call asks for its answer event by event (streamed). */
const isStreamed = (
  face: Face,
  rest: string,
  search: string,
  json: Record<string, unknown> | null,
) =>
  face === 'google'
    ? rest.endsWith(':streamGenerateContent') && new URLSearchParams(search).get('alt') === 'sse'
    : json?.stream === true;

/**
 * Whether a call's model is one Sink lists. Only Google names a model `models/<name>` in some places and `<name>` in
 * others; in the other formats a name is exact, as it is sent on (review M3, finding 14).
 */
const sameModel = (face: Face, listed: string, asked: string) =>
  face === 'google'
    ? listed.replace(/^models\//, '') === asked.replace(/^models\//, '')
    : listed === asked;

function jsonOf(body: Buffer | undefined): Record<string, unknown> | null {
  if (!body || !body.length) return null;
  try {
    const parsed = JSON.parse(body.toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The same request with another model name: only the characters of that one value change, everything else goes on byte
 * for byte (AGENTS.md: Sink never changes a request's content; GPT's last M3 check, C4). Reading the JSON and writing it
 * again would round numbers it can't hold and respell others. `body` is JSON that `jsonOf` could read, so its marks
 * can be followed; they are single bytes in UTF-8, so the bytes are looked at one by one, as they are.
 */
export function withModel(body: Buffer, model: string): Buffer {
  const text = body.toString('latin1');
  const name = Buffer.from(JSON.stringify(model));
  /** The end of the string that starts at `at`, after its closing quote. */
  const stringEnd = (at: number): number => {
    for (let end = text.indexOf('"', at + 1); ; end = text.indexOf('"', end + 1)) {
      if (end === -1) return text.length;
      let slashes = 0;
      while (text[end - 1 - slashes] === '\\') slashes++;
      if (slashes % 2 === 0) return end + 1;
    }
  };
  const parts: Buffer[] = [];
  let copied = 0;
  let depth = 0;
  // The top object's own key being read, and where its value starts.
  let key: string | null = null;
  let valueAt = -1;
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '"') {
      const end = stringEnd(i);
      if (depth === 1 && valueAt === -1) key = JSON.parse(text.slice(i, end)) as string;
      i = end;
      continue;
    }
    if (c === '{' || c === '[') depth++;
    else if (c === ':' && depth === 1) valueAt = i + 1;
    else if (c === '}' || c === ']' || c === ',') {
      if (depth === 1) {
        if (key === 'model' && valueAt !== -1) {
          const value = text.slice(valueAt, i);
          const from = valueAt + (value.length - value.trimStart().length);
          parts.push(body.subarray(copied, from), name);
          copied = valueAt + value.trimEnd().length;
        }
        key = null;
        valueAt = -1;
      }
      if (c !== ',') depth--;
    }
    i++;
  }
  parts.push(body.subarray(copied));
  return Buffer.concat(parts);
}

type Face = HarnessFormat;

class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly kind = 'invalid_request_error',
  ) {
    super(message);
  }
}

/** A provider's door in the gateway at `base`, for one format: where a harness sends what it sent the provider. */
export function gatewayProviderAddress(
  base: string,
  providerId: string,
  format: HarnessFormat,
): string {
  return `${base}/gw/p/${encodeURIComponent(providerId)}/${format}`;
}

/** Where a format's paths start at a provider: the same rule each harness used when it talked to the provider itself. */
export function formatBase(format: HarnessFormat, address: string): string {
  if (format === 'openai') return openAIBase(address);
  if (format === 'google') return googleBase(address);
  return withoutV1(address);
}

function hashOf(pass: string): string {
  return crypto.createHash('sha256').update(pass).digest('hex');
}

/** Failures to connect at all. A server that took the request and answers late or breaks off isn't among them. */
const NO_CONNECTION = new Set([
  'ECONNREFUSED',
  'EHOSTDOWN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * What a harness, and so the user, is told about a call to a provider that is off. Not a 5xx: Claude Code repeats those
 * eleven times without a word, almost five minutes for a computer that is off. It takes a 424 as final. Codex and Pi
 * still try a few times, and say so.
 */
function offlineError(provider: string, model: string | null, usedFor: readonly string[] = []) {
  const what = model ? `${model} can't answer` : "it can't answer";
  const use = usedFor.length ? ` It is ${usedFor.join(' and ')}.` : '';
  return new GatewayError(
    424,
    `${provider} is offline, so ${what}.${use} Turn its server on, or choose another model. A role's model is in Settings → Models.`,
    'api_error',
  );
}

function errorBody(face: Face, status: number, message: string, kind: string): string {
  if (face === 'anthropic')
    return JSON.stringify({ type: 'error', error: { type: kind, message } });
  if (face === 'google')
    return JSON.stringify({ error: { code: status, message, status: kind.toUpperCase() } });
  return JSON.stringify({ error: { message, type: kind, code: null } });
}

/** An error text without the key, nor anything sent as a bearer token (architecture 6.1b, rule 7). */
function hideIn(text: string, key: string | null): string {
  return hidePasses(
    removeKey(text, key).replace(/(Bearer\s+)[A-Za-z0-9._~+/=%-]{8,}/gi, '$1[key removed]'),
  );
}

export class ModelGateway {
  private server: http.Server | null = null;
  private starting: Promise<string> | null = null;
  private base: string | null = null;
  /** Passes by their hash: a pass is never kept in the clear. */
  private readonly passes = new Map<string, { grant: GatewayGrant; ended: AbortController }>();
  private readonly fetchImpl: typeof fetch;
  private readonly anthropicAddress: string;
  private readonly maxBody: number;

  constructor(private readonly opts: ModelGatewayOptions) {
    this.fetchImpl = opts.fetchImpl ?? patientFetch;
    this.anthropicAddress = (opts.anthropicAddress ?? DEFAULT_ANTHROPIC).replace(/\/+$/, '');
    this.maxBody = opts.maxBodyBytes ?? DEFAULT_MAX_BODY;
  }

  /**
   * Starts listening, once, at a free port, only where the harnesses are: on this computer (`127.0.0.1`), or on the
   * inside network the Workspace box shares (two-boxes.ts). Returns the gateway's address, as the harnesses use it.
   */
  start(): Promise<string> {
    if (this.starting) return this.starting;
    const server = http.createServer((req, res) => void this.handle(req, res));
    // A model may think for minutes before its first byte: no time limit on a request under way.
    server.requestTimeout = 0;
    server.headersTimeout = 60_000;
    server.keepAliveTimeout = 5_000;
    // The gateway never keeps Sink running by itself (a connector's own one in tests, or after Sink's main server
    // closed): it serves while Sink runs.
    server.unref();
    this.server = server;
    const { listen, name } = coreLink();
    this.starting = new Promise<string>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, listen, () => {
        server.off('error', reject);
        const { port } = server.address() as AddressInfo;
        this.base = `http://${name}:${port}`;
        resolve(this.base);
      });
    });
    this.starting.catch(() => {
      this.starting = null;
      this.server = null;
    });
    return this.starting;
  }

  /** The gateway's address, starting it first when needed. */
  address(): Promise<string> {
    return this.base ? Promise.resolve(this.base) : this.start();
  }

  /** Claude Code's address (its ANTHROPIC_BASE_URL). */
  async anthropicAddressForClaude(): Promise<string> {
    return `${await this.address()}/gw/models/anthropic`;
  }

  /** A harness's address for one provider in one format: what it would have used as that provider's address. */
  async providerAddress(providerId: string, format: HarnessFormat): Promise<string> {
    return gatewayProviderAddress(await this.address(), providerId, format);
  }

  /** Makes a pass. It is kept only in memory (as its hash) and works until revoked or Sink stops. */
  issue(grant: GatewayGrant): IssuedPass {
    const pass = `${PASS_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
    const hash = hashOf(pass);
    const entry = { grant, ended: new AbortController() };
    this.passes.set(hash, entry);
    return {
      pass,
      revoke: () => {
        if (this.passes.get(hash) === entry) this.passes.delete(hash);
        entry.ended.abort();
      },
    };
  }

  /** How many passes work now (tests and Server Stats). */
  get passCount(): number {
    return this.passes.size;
  }

  async close(): Promise<void> {
    for (const entry of this.passes.values()) entry.ended.abort();
    this.passes.clear();
    const server = this.server;
    this.server = null;
    this.starting = null;
    this.base = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ==========================================================================
  // One request
  // ==========================================================================

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let url: URL;
    try {
      // A malformed request target (e.g. "//") must not throw out of this async handler: that became an unhandled
      // rejection and left the request hanging. Answer it like any other bad address instead (audit 2026-12-24).
      url = new URL(req.url ?? '/', 'http://gateway');
    } catch {
      this.fail(res, 'anthropic', new GatewayError(400, 'Bad request path.'));
      return;
    }
    const parts = url.pathname.split('/');
    // ['', 'gw', 'p', id, format, ...rest] or ['', 'gw', 'models', 'anthropic', ...rest]
    let face: Face = 'anthropic';
    try {
      if (parts[1] === 'gw' && parts[2] === 'p' && parts.length >= 5) {
        face = this.faceOf(parts[4]);
        const rest = `/${parts.slice(5).join('/')}`;
        await this.byProvider(req, res, decodeURIComponent(parts[3]), face, rest, url.search);
      } else if (parts[1] === 'gw' && parts[2] === 'models' && parts[3] === 'anthropic') {
        const rest = `/${parts.slice(4).join('/')}`;
        await this.byModel(req, res, rest, url.search);
      } else {
        throw new GatewayError(404, 'Not a model gateway address.', 'not_found_error');
      }
    } catch (err) {
      const e =
        err instanceof GatewayError
          ? err
          : new GatewayError(500, err instanceof Error ? err.message : String(err), 'api_error');
      this.fail(res, face, e);
    }
  }

  private faceOf(name: string | undefined): Face {
    if (name === 'openai' || name === 'anthropic' || name === 'google') return name;
    throw new GatewayError(404, 'Not a model gateway address.', 'not_found_error');
  }

  private fail(res: http.ServerResponse, face: Face, e: GatewayError): void {
    // Sent part of an answer already, or the harness is gone (a pass that ended during its upload): nothing to say.
    if (res.headersSent || res.destroyed || res.socket?.destroyed) {
      res.destroy();
      return;
    }
    res.writeHead(e.status, { 'content-type': 'application/json' });
    res.end(
      errorBody(face, e.status, e.message, e.status === 401 ? 'authentication_error' : e.kind),
    );
  }

  /**
   * The pass a request carries, only where its format puts a key (review M3, finding 13): Sink's own header (Claude
   * Code next to its login); on the Anthropic face `x-api-key` or a bearer token; on the OpenAI face a bearer token; on
   * Google's `x-goog-api-key` or `?key=`.
   */
  private passOf(
    req: http.IncomingMessage,
    face: Face,
    search: string,
  ): { grant: GatewayGrant; ended: AbortSignal } {
    const candidates: string[] = [];
    const header = (name: string) => {
      const v = req.headers[name];
      if (typeof v === 'string') candidates.push(v.trim());
    };
    header(PASS_HEADER);
    if (face === 'anthropic') header('x-api-key');
    if (face === 'google') header('x-goog-api-key');
    if (face !== 'google') {
      const auth = req.headers.authorization;
      if (typeof auth === 'string' && /^bearer\s+/i.test(auth))
        candidates.push(auth.replace(/^bearer\s+/i, '').trim());
    }
    if (face === 'google') {
      const inAddress = search ? new URLSearchParams(search).get('key') : null;
      if (inAddress) candidates.push(inAddress.trim());
    }
    for (const c of candidates) {
      if (!c.startsWith(PASS_PREFIX)) continue;
      const entry = this.passes.get(hashOf(c));
      if (entry) return { grant: entry.grant, ended: entry.ended.signal };
    }
    throw new GatewayError(
      401,
      "Sink's model gateway doesn't know this pass: the chat's harness program has ended or Sink restarted. Send the message again.",
    );
  }

  /** The harness's own login on a request: an Authorization header that isn't a pass. */
  private loginOf(req: http.IncomingMessage): boolean {
    const auth = req.headers.authorization;
    return typeof auth === 'string' && !auth.replace(/^bearer\s+/i, '').startsWith(PASS_PREFIX);
  }

  /**
   * The provider as it is right now, for a call about to be sent: still in Settings → Providers
   * (review M3, finding 3: the decision is made here, at the moment of sending, not by an earlier list).
   */
  private provider(id: string): GatewayProvider {
    const p = this.opts.providers().find((x) => x.id === id);
    if (!p)
      throw new GatewayError(
        404,
        'That provider is no longer in Settings → Providers. Choose another model for this chat.',
        'not_found_error',
      );
    return p;
  }

  /**
   * The request's body, up to the size limit. A pass that ends while it still comes in stops the reading at once
   * (review M3, finding 15): nothing is kept for a call that can't go anywhere.
   */
  private async body(req: http.IncomingMessage, ended: AbortSignal): Promise<Buffer | undefined> {
    if (req.method === 'GET' || req.method === 'HEAD') return undefined;
    if (ended.aborted) throw new GatewayError(401, 'The pass has ended.');
    const stop = () => req.destroy();
    ended.addEventListener('abort', stop, { once: true });
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        const b = chunk as Buffer;
        size += b.length;
        if (size > this.maxBody)
          throw new GatewayError(413, 'The request is too big for Sink.', 'request_too_large');
        chunks.push(b);
      }
    } catch (err) {
      if (ended.aborted) throw new GatewayError(401, 'The pass has ended.');
      throw err;
    } finally {
      ended.removeEventListener('abort', stop);
    }
    return Buffer.concat(chunks);
  }

  private async byProvider(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    providerId: string,
    face: Face,
    rest: string,
    search: string,
  ): Promise<void> {
    const { grant, ended } = this.passOf(req, face, search);
    const mayUse =
      (grant.providers === 'all' || grant.providers?.includes(providerId) === true) &&
      grant.formats?.includes(face) === true;
    if (!mayUse)
      throw new GatewayError(403, 'This chat may not use that provider.', 'permission_error');
    const body = await this.body(req, ended);
    // Looked up once the request is all here, so what it finds is how the provider is now.
    const provider = this.provider(providerId);
    const json = jsonOf(body);
    const model = modelOfCall(face, rest, json);
    const streamed = isStreamed(face, rest, search, json);
    this.checkCall(req, provider, face, rest, model);
    if (req.method === 'GET') return this.answerModelList(res, face, provider.models[face] ?? []);
    await this.toProvider(req, res, {
      provider,
      face,
      rest,
      search,
      body,
      ended,
      grant,
      model,
      streamed,
    });
  }

  /**
   * A model list, answered by Sink from the provider's models in Sink (its checked list after the format's filter,
   * and the models added by name), in the format's own shape: the same list the harness may use, and the provider is
   * not asked (review M3, finding 14).
   */
  private answerModelList(
    res: http.ServerResponse,
    face: Face,
    models: ReadonlyArray<{ name: string }>,
  ): void {
    const names = models.map((m) => m.name);
    let body: unknown;
    if (face === 'anthropic')
      body = {
        data: names.map((id) => ({
          type: 'model',
          id,
          display_name: id,
          created_at: '1970-01-01T00:00:00Z',
        })),
        has_more: false,
        first_id: names[0] ?? null,
        last_id: names[names.length - 1] ?? null,
      };
    else if (face === 'google')
      body = {
        models: names.map((n) => {
          const name = n.startsWith('models/') ? n : `models/${n}`;
          return { name, displayName: name.slice('models/'.length) };
        }),
      };
    else
      body = {
        object: 'list',
        data: names.map((id) => ({ id, object: 'model', created: 0, owned_by: 'sink' })),
      };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  /**
   * Only a model call of the format (rule 2), and only for a model the provider offers in Sink (rule 3), by the exact
   * name that is sent on. A call that must name a model and doesn't is not shaped like a model call.
   */
  private checkCall(
    req: http.IncomingMessage,
    provider: GatewayProvider,
    face: Face,
    rest: string,
    model: string | null,
  ): void {
    if (!MODEL_CALLS[face].some((c) => c.method === req.method && c.path.test(rest)))
      throw new GatewayError(
        403,
        `Sink's model gateway passes only model calls; ${req.method} ${rest} is not one.`,
        'permission_error',
      );
    if (req.method === 'GET') return;
    if (model === null) throw new GatewayError(400, 'The request names no model.');
    if (!(provider.models[face] ?? []).some((m) => sameModel(face, m.name, model)))
      throw new GatewayError(
        404,
        `${provider.name} offers no model ${model} in Sink. Choose one of its models, or add it by name in Settings → Providers.`,
        'not_found_error',
      );
  }

  private async byModel(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    rest: string,
    search: string,
  ): Promise<void> {
    const { grant, ended } = this.passOf(req, 'anthropic', search);
    const body = await this.body(req, ended);
    const json = jsonOf(body);
    const asked = typeof json?.model === 'string' ? json.model : null;
    const route = asked !== null ? grant.anthropicRoutes?.[asked] : undefined;
    if (route) {
      const provider = this.provider(route.providerId);
      this.checkCall(req, provider, 'anthropic', rest, route.model);
      // The provider's own name for the model, when the harness knows it by another.
      const sent = body && asked !== route.model ? withModel(body, route.model) : body;
      await this.toProvider(req, res, {
        provider,
        face: 'anthropic',
        rest,
        search,
        body: sent,
        ended,
        grant,
        model: route.model,
        streamed: isStreamed('anthropic', rest, search, json),
        usedFor: route.usedFor,
      });
      return;
    }
    if (grant.anthropicLogin && this.loginOf(req)) {
      await this.toAnthropic(req, res, { rest, search, body, ended, grant });
      return;
    }
    if (asked === null && req.method === 'GET' && /^\/v1\/models\/?$/.test(rest)) {
      // The program's models, so a harness that asks for its list sees what it may use.
      this.answerModelList(
        res,
        'anthropic',
        Object.keys(grant.anthropicRoutes ?? {}).map((name) => ({ name })),
      );
      return;
    }
    throw new GatewayError(
      404,
      asked === null
        ? "Sink's model gateway can't tell which model this request is for."
        : `${asked} is not one of this chat's models in Sink. Choose it in the model picker or in Settings → Models.`,
      'not_found_error',
    );
  }

  /** Headers for the provider: the allowed ones of the harness's (rule 6), then the provider's key. */
  private headersFor(
    req: http.IncomingMessage,
    face: Face,
    key: string | null,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || !allowedOut(name)) continue;
      out[name] = Array.isArray(value) ? value.join(', ') : value;
    }
    // The login came off, so its own beta flag comes off too: a provider that passes requests on to Anthropic with a
    // key (LiteLLM) would otherwise ask for a login it doesn't have.
    const beta = out['anthropic-beta'];
    if (beta !== undefined) {
      const kept = beta
        .split(',')
        .map((b) => b.trim())
        .filter((b) => b && !/^oauth-/i.test(b));
      if (kept.length) out['anthropic-beta'] = kept.join(',');
      else delete out['anthropic-beta'];
    }
    if (key) {
      if (face === 'anthropic') out['x-api-key'] = key;
      else if (face === 'google') out['x-goog-api-key'] = key;
      else out.authorization = `Bearer ${key}`;
    }
    return out;
  }

  private async toProvider(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    a: {
      provider: GatewayProvider;
      face: Face;
      rest: string;
      search: string;
      body: Buffer | undefined;
      ended: AbortSignal;
      grant: GatewayGrant;
      /** The model asked for, by the provider's own name. */
      model: string | null;
      streamed: boolean;
      usedFor?: readonly string[];
    },
  ): Promise<void> {
    const base = formatBase(a.face, a.provider.address);
    const target = `${base.replace(/\/+$/, '')}${a.rest}${this.searchFor(a.face, a.search)}`;
    // The key only to the provider's own address, the rule for every key Sink sends (rule 4, PROVIDERS.md).
    const key = keyMayGoTo(target, a.provider.address) ? a.provider.key : null;
    const headers = this.headersFor(req, a.face, key);
    await this.forward(req, res, {
      target,
      headers,
      body: a.body,
      face: a.face,
      ended: a.ended,
      who: a.provider.name,
      key: a.provider.key,
      fromProvider: true,
      signOfLife: a.streamed && a.provider.localModels === true,
      grant: a.grant,
      whenOffline: () =>
        this.opts.providers().find((p) => p.id === a.provider.id)?.offline
          ? offlineError(a.provider.name, a.model, a.usedFor)
          : null,
    });
  }

  /**
   * A query without a pass in it, for every format (review M3, finding 13), and on Google's format without any `key`:
   * that is where Google's format carries the key, and the harness's is the pass.
   */
  private searchFor(face: Face, search: string): string {
    if (!search) return search;
    const params = new URLSearchParams(search);
    for (const value of params.getAll('key'))
      if (face === 'google' || value.trim().startsWith(PASS_PREFIX)) params.delete('key', value);
    const s = params.toString();
    return s ? `?${s}` : '';
  }

  private async toAnthropic(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    a: {
      rest: string;
      search: string;
      body: Buffer | undefined;
      ended: AbortSignal;
      grant: GatewayGrant;
    },
  ): Promise<void> {
    // Unchanged: the login and every `anthropic-*` header and body field (Claude Code's gateway guide). Only the
    // pass and the connection's own headers stay here.
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || HOP_HEADERS.has(name)) continue;
      const v = Array.isArray(value) ? value.join(', ') : value;
      // A pass never leaves Sink, in whichever header the harness put it.
      if (KEY_HEADERS.includes(name) && v.replace(/^bearer\s+/i, '').startsWith(PASS_PREFIX))
        continue;
      headers[name] = v;
    }
    await this.forward(req, res, {
      target: `${this.anthropicAddress}${a.rest}${this.searchFor('anthropic', a.search)}`,
      headers,
      body: a.body,
      face: 'anthropic',
      ended: a.ended,
      who: 'Anthropic',
      key: null,
      // Claude Code's own login, to Anthropic: the answer comes back as Anthropic sent it (no key of Sink's is in it,
      // and Claude Code reads its plan's limits from the headers).
      fromProvider: false,
      grant: a.grant,
    });
  }

  private async forward(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    a: {
      target: string;
      headers: Record<string, string>;
      body: Buffer | undefined;
      face: Face;
      ended: AbortSignal;
      who: string;
      key: string | null;
      /** A provider's answer, to a call Sink added the key to: only listed headers back, the key removed everywhere. */
      fromProvider: boolean;
      /** Whether the harness is told that the model is still at work while it is silent. */
      signOfLife?: boolean;
      grant: GatewayGrant;
      /** The answer when no connection could be made and Sink's last check couldn't reach it either, else null. */
      whenOffline?: () => GatewayError | null;
    },
  ): Promise<void> {
    const stop = new AbortController();
    const onEnded = () => stop.abort();
    a.ended.addEventListener('abort', onEnded, { once: true });
    // The harness hung up: the provider is told at once, so a stopped turn stops costing.
    const onClose = () => {
      if (!res.writableFinished) stop.abort();
    };
    res.once('close', onClose);
    const life = a.signOfLife ? new SignOfLife(res, a.face, this.opts.quietMs) : null;
    try {
      if (a.ended.aborted) throw new GatewayError(401, 'The pass has ended.');
      let answer: Response;
      try {
        answer = await this.fetchImpl(a.target, {
          method: req.method ?? 'GET',
          headers: a.headers,
          body: a.body && a.body.length ? new Uint8Array(a.body) : undefined,
          redirect: 'manual',
          signal: stop.signal,
        });
      } catch (err) {
        if (stop.signal.aborted) return void res.destroy();
        const cause =
          err instanceof Error ? (err.cause as NodeJS.ErrnoException | undefined) : null;
        const why = err instanceof Error ? cause?.message || err.message : '';
        const code = cause?.code ?? '';
        const noConnection = NO_CONNECTION.has(code);
        const offline = noConnection ? a.whenOffline?.() : null;
        if (offline) {
          this.opts.log?.('warn', hideIn(`${a.grant.label}: ${a.who} is offline: ${why}`, a.key));
          throw offline;
        }
        this.opts.log?.(
          'warn',
          hideIn(`${a.grant.label}: could not reach ${a.who}: ${why}`, a.key),
        );
        // The chat shows this, so no program text where plain words say the same (the log above keeps the rest).
        const said = noConnection ? (connectionWords(code) ?? 'No answer.') : why;
        throw new GatewayError(
          502,
          hideIn(`Sink could not reach ${a.who}: ${said}`, a.key),
          'api_error',
        );
      }
      if (answer.status >= 300 && answer.status < 400) {
        void answer.body?.cancel().catch(() => {});
        throw new GatewayError(
          502,
          `${a.who} answered with a redirect (${answer.status}). Sink never sends a request on to another address.`,
          'api_error',
        );
      }
      const headers: Record<string, string> = {};
      answer.headers.forEach((value, name) => {
        if (ANSWER_DROP.has(name)) return;
        // From a provider: only listed headers, and none that holds the key.
        if (a.fromProvider && (!allowedBack(name) || removeKey(value, a.key) !== value)) return;
        headers[name] = value;
      });
      if (answer.status >= 400) {
        // Errors come back word for word, keys hidden, so the Chat can show the provider's own message; a long one is
        // cut, so a huge error page can't hold Sink up (review M3, finding 15).
        const text = await readSome(answer, MAX_ERROR_BYTES);
        life?.stop();
        if (life?.early)
          life.failLate(
            hideIn(text, a.key),
            errorBody(a.face, answer.status, hideIn(text, a.key), 'api_error'),
          );
        else {
          res.writeHead(answer.status, headers);
          res.end(hideIn(text, a.key));
        }
        this.opts.log?.(
          'warn',
          `${a.grant.label}: ${a.who} answered ${answer.status} to ${req.method} ${new URL(a.target).pathname}`,
        );
        return;
      }
      if (!life?.early) {
        // Asked for events, answered with something else: nothing may stand in between.
        if (!/^text\/event-stream/i.test(answer.headers.get('content-type') ?? '')) life?.stop();
        res.writeHead(answer.status, headers);
        res.flushHeaders();
      }
      if (!answer.body) return void res.end();
      // The key is removed from a provider's answer as it streams, as from its errors (review M3, finding 2).
      const scrub = keyScrubber(a.fromProvider ? a.key : null);
      const send = async (bytes: Uint8Array): Promise<void> => {
        life?.heard(bytes);
        if (!bytes.length || res.write(bytes)) return;
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.once('drain', done);
          res.once('close', done);
        });
      };
      try {
        for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
          await send(scrub.push(chunk));
          if (res.destroyed) break;
        }
        if (!res.destroyed) await send(scrub.end());
        res.end();
      } catch {
        // The provider's stream broke off, or the pass ended: the harness sees a cut-off answer, as from the provider.
        res.destroy();
      }
    } catch (err) {
      if (!life?.early || !(err instanceof GatewayError) || res.destroyed) throw err;
      life.failLate(errorBody(a.face, err.status, err.message, err.kind));
    } finally {
      life?.stop();
      a.ended.removeEventListener('abort', onEnded);
      res.off('close', onClose);
    }
  }
}

/** At most `max` bytes of an answer as text; the rest isn't read (the answer is cancelled). */
async function readSome(answer: Response, max: number): Promise<string> {
  if (!answer.body) return '';
  const chunks: Buffer[] = [];
  let size = 0;
  let cut = false;
  try {
    for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
      const room = max - size;
      if (chunk.length > room) {
        chunks.push(Buffer.from(chunk.subarray(0, room)));
        cut = true;
        break;
      }
      chunks.push(Buffer.from(chunk));
      size += chunk.length;
    }
  } catch {
    // Cut off by the provider: what came is what there is.
  }
  if (cut) void answer.body.cancel().catch(() => {});
  const text = Buffer.concat(chunks).toString('utf8');
  return cut ? `${text}… (cut by Sink: the answer was longer)` : text;
}
