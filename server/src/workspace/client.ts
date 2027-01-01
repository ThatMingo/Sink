import http from 'node:http';
import https from 'node:https';
import { PassThrough, Readable } from 'node:stream';
import type {
  ReadableStream as WebReadableStream,
  ReadableStreamReadResult,
} from 'node:stream/web';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_JSON_MAX_BYTES,
  WORKSPACE_LIST_MAX_ENTRIES,
  WORKSPACE_MTIME_HEADER,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_REALPATH_MAX,
  WORKSPACE_RUNNABLE_MAX,
  WORKSPACE_RUN_DEFAULT_MAX_BYTES,
  WORKSPACE_RUN_DEFAULT_TIMEOUT_MS,
  WORKSPACE_TOKEN_HEADER,
  WORKSPACE_ZIP_SKIPPED_HEADER,
  WORKSPACE_ZIP_TOTAL_HEADER,
  type WorkspaceCopyRequest,
  type WorkspaceDeleteRequest,
  type WorkspaceIfMatch,
  type WorkspaceDiskSpace,
  type WorkspaceFamilies,
  type WorkspaceHello,
  type WorkspacePictures,
  type WorkspaceList,
  type WorkspaceMkdirRequest,
  type WorkspacePackages,
  type WorkspacePorts,
  type WorkspaceProcesses,
  type WorkspaceProgram,
  type WorkspaceProgramStart,
  type WorkspaceRenameRequest,
  type WorkspaceRunRequest,
  type WorkspaceRunResult,
  type WorkspaceSignal,
  type WorkspaceStat,
  type WorkspaceStopProcess,
  type WorkspaceWritten,
  type WorkspaceZipProgress,
  type WorkspaceZipRequest,
} from '@sink/shared';
import {
  WorkspaceCallError,
  badAnswer,
  versionMismatch,
  workspaceDown,
  workspaceText,
} from './errors.js';
import {
  asDiskSpace,
  asDiskUsage,
  asErrorBody,
  asHello,
  asList,
  asOk,
  asFamilies,
  asPackages,
  asPorts,
  asProcesses,
  asProgram,
  asPictures,
  asRealPaths,
  asRunnable,
  asPrograms,
  asRunResult,
  asStat,
  asWritten,
  asZipProgress,
} from './shapes.js';
import {
  ProgramConnection,
  WatchConnection,
  type ProgramConnectionOptions,
  type WatchOptions,
} from './live.js';

/**
 * Core's side of the workspace service (SINK-ARCHITECTURE.md, section 5; M2-PLAN.md, step M2a). Every call has a
 * time limit, carries the token and the protocol number, and checks that the answer comes from a service of the same
 * protocol; every answer's size and shape is checked before Sink uses it (section 5.7). A call that doesn't work
 * throws a `WorkspaceCallError` whose message is in plain words: "Workspace not reachable", "The Workspace speaks
 * protocol X; this Sink needs Y", or what the service said. Saves are never retried by themselves (section 5.3).
 */

export interface WorkspaceEndpoint {
  /** Where the service answers, such as `http://workspace:7070` (no path). */
  url: string;
  token: string;
}

export interface WorkspaceClientOptions {
  /** Time limit for a plain request, start to end (default 30 s). Streams have it until their answer starts. */
  timeoutMs?: number;
}

export interface CallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface SendOptions extends CallOptions {
  body?: string | Buffer | Readable;
  contentType?: string;
  headers?: Record<string, string>;
  /** Statuses besides 2xx that are answers, not failures (416 for a Range past the end). */
  okStatuses?: number[];
}

/** The biggest JSON answer read, besides folder lists, program lists and run results (which have their own). */
const ANSWER_MAX_BYTES = 1024 * 1024;
/** A folder list of 50,000 entries with long names. */
const LIST_MAX_BYTES = WORKSPACE_LIST_MAX_ENTRIES * 600;
const PROGRAMS_MAX_BYTES = 16 * 1024 * 1024;
/**
 * The biggest chat history file Sink reads into memory to show a chat (review M2, finding 3). Real ones are a few
 * MB to tens of MB; a bigger one is refused in plain words instead of filling Sink's memory.
 */
export const WORKSPACE_HISTORY_MAX_BYTES = 128 * 1024 * 1024;
/** Whole-file reads into memory (chat histories, Git's files) that run at once; more wait for their turn. */
const MEMORY_READS_AT_ONCE = 4;

export interface WorkspaceReadResult {
  /** 200 for the whole file, 206 for a part (Range). */
  status: 200 | 206;
  /** The file's whole size, whatever part was asked for. */
  size: number;
  mtimeMs: number;
  /** The bytes, as they come. Read it to the end or destroy it. */
  body: Readable;
}

export interface WorkspaceZipResult {
  totalBytes: number;
  skipped: number;
  body: Readable;
}

export class WorkspaceClient {
  private endpoint: WorkspaceEndpoint;
  private readonly timeoutMs: number;

  constructor(endpoint: WorkspaceEndpoint, opts: WorkspaceClientOptions = {}) {
    this.endpoint = checkEndpoint(endpoint);
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  /** The self-started service comes back on another port after a restart. */
  setEndpoint(endpoint: WorkspaceEndpoint): void {
    this.endpoint = checkEndpoint(endpoint);
  }

  get url(): string {
    return this.endpoint.url;
  }

  /** The headers every call carries, for the live connections too. */
  headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.endpoint.token}`,
      [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
    };
  }

  // ---- Plain requests --------------------------------------------------------------------------------------------

  /**
   * One request, for an answer read as a stream (file reads, zips). Answers once its headers arrived and say it went
   * well and came from a service of the same protocol; anything else throws. The time limit covers the wait for the
   * headers, then each wait for more of the body (review M2, finding 3): a body that stops coming for that long ends
   * with `timed_out`, and the request to the service is cancelled. `body(expected)` counts the bytes itself: more than
   * `expected` is refused at once, fewer is an error at the end (never a short file taken as whole).
   */
  private async streamed(
    method: string,
    pathAndQuery: string,
    init: SendOptions = {},
  ): Promise<{ res: Response; body: (expected: number | null) => Readable; cancel: () => void }> {
    const timeoutMs = init.timeoutMs ?? this.timeoutMs;
    const sent = await this.send(method, pathAndQuery, init);
    sent.done();
    let taken = false;
    return {
      res: sent.res,
      cancel: () => {
        if (taken) return;
        taken = true;
        sent.abort(new Error('not read'));
        void sent.res.body?.cancel().catch(() => undefined);
      },
      body: (expected) => {
        taken = true;
        return watchedBody(sent.res, expected, timeoutMs, sent.abort);
      },
    };
  }

  /** Whole-file reads into memory (`maxBytes`) going on now, and the ones waiting for their turn. */
  private memoryReads = 0;
  private readonly memoryWaiters: Array<() => void> = [];

  /** Waits until fewer than `MEMORY_READS_AT_ONCE` whole-file reads into memory run; the answer frees the place. */
  private async memoryRead(): Promise<() => void> {
    if (this.memoryReads >= MEMORY_READS_AT_ONCE)
      await new Promise<void>((resolve) => this.memoryWaiters.push(resolve));
    else this.memoryReads += 1;
    let freed = false;
    return () => {
      if (freed) return;
      freed = true;
      const next = this.memoryWaiters.shift();
      if (next) next();
      else this.memoryReads -= 1;
    };
  }

  /** One request whose time limit lasts until `done` (after its body was read). */
  private async send(
    method: string,
    pathAndQuery: string,
    init: SendOptions,
  ): Promise<{
    res: Response;
    done: () => void;
    timedOut: () => WorkspaceCallError | null;
    abort: (reason: unknown) => void;
  }> {
    const timeoutMs = init.timeoutMs ?? this.timeoutMs;
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(new Error('timeout')), timeoutMs);
    const done = () => clearTimeout(timeout);
    const timedOut = () =>
      timer.signal.aborted
        ? new WorkspaceCallError(
            'timed_out',
            `The Workspace didn't answer within ${Math.round(timeoutMs / 1000)} s`,
          )
        : null;
    const signal = init.signal ? AbortSignal.any([timer.signal, init.signal]) : timer.signal;
    const { body } = init;
    let res: Response;
    try {
      res = await fetch(`${this.endpoint.url}${pathAndQuery}`, {
        method,
        headers: {
          ...this.headers(),
          ...(init.contentType ? { 'content-type': init.contentType } : {}),
          ...init.headers,
        },
        signal,
        redirect: 'manual',
        ...(body === undefined
          ? {}
          : body instanceof Readable
            ? { body: Readable.toWeb(body) as ReadableStream, duplex: 'half' }
            : { body }),
      } as RequestInit);
    } catch (err) {
      done();
      if (init.signal?.aborted) throw init.signal.reason ?? err;
      throw timedOut() ?? workspaceDown(causeOf(err));
    }
    try {
      const protocol = res.headers.get(WORKSPACE_PROTOCOL_HEADER);
      if (protocol !== String(WORKSPACE_PROTOCOL)) {
        await res.body?.cancel();
        const n = protocol !== null && /^\d{1,9}$/.test(protocol) ? Number(protocol) : null;
        throw versionMismatch(n, res.headers.get(WORKSPACE_BUILD_HEADER) ?? undefined);
      }
      if (!res.ok && !init.okStatuses?.includes(res.status)) throw await failure(res);
    } catch (err) {
      done();
      throw timedOut() ?? err;
    }
    return { res, done, timedOut, abort: (reason) => timer.abort(reason) };
  }

  /** A request with a JSON answer, read up to `maxBytes`, then checked by `shape`. */
  private async json<T>(
    method: string,
    pathAndQuery: string,
    shape: (value: unknown) => T,
    opts: SendOptions & { json?: unknown; maxBytes?: number } = {},
  ): Promise<T> {
    const sent = await this.send(method, pathAndQuery, {
      ...opts,
      ...(opts.json === undefined
        ? {}
        : { body: JSON.stringify(opts.json), contentType: 'application/json' }),
    });
    let text: string;
    try {
      text = await readText(sent.res, opts.maxBytes ?? ANSWER_MAX_BYTES);
    } catch (err) {
      throw sent.timedOut() ?? err;
    } finally {
      sent.done();
    }
    return shape(parseJson(text));
  }

  hello(opts?: CallOptions): Promise<WorkspaceHello> {
    return this.json('GET', '/v1/hello', asHello, opts);
  }

  stat(path: string, opts: CallOptions & Within = {}): Promise<WorkspaceStat> {
    return this.json('GET', `/v1/fs/stat?${query({ path, ...within(opts) })}`, asStat, opts);
  }

  list(path: string, opts: CallOptions & Within = {}): Promise<WorkspaceList> {
    return this.json('GET', `/v1/fs/list?${query({ path, ...within(opts) })}`, asList, {
      ...opts,
      maxBytes: LIST_MAX_BYTES,
    });
  }

  /**
   * A file's bytes, streamed. `range` asks for a part (`start` to `end`, both included; `end` left out = to the end).
   * A start past the end answers an empty body with status 206. The answer is checked against what was asked (review
   * M2, finding 3): a part must start where asked and end no later than asked, and the bytes are counted here, not
   * taken from the service's word. `maxBytes`: the read goes into memory; a bigger file or part is refused before
   * reading (`too_big`), and only a few such reads run at once.
   */
  async read(
    path: string,
    opts: CallOptions &
      Within & {
        range?: { start: number; end?: number };
        maxBytes?: number;
        /** A picture, which may lie anywhere in the box; anything else is `not_found`. */
        picture?: boolean;
      } = {},
  ): Promise<WorkspaceReadResult> {
    const { range } = opts;
    if (
      range &&
      (!Number.isSafeInteger(range.start) ||
        range.start < 0 ||
        (range.end !== undefined && (!Number.isSafeInteger(range.end) || range.end < range.start)))
    )
      throw new WorkspaceCallError(
        'bad_request',
        'A part of a file must start at 0 or later and end after it starts',
      );
    const free = opts.maxBytes === undefined ? () => undefined : await this.memoryRead();
    let sent: Awaited<ReturnType<WorkspaceClient['streamed']>>;
    try {
      sent = await this.streamed(
        'GET',
        `/v1/fs/${opts.picture ? 'picture' : 'read'}?${query({ path, ...within(opts) })}`,
        {
          ...opts,
          okStatuses: [416],
          ...(range ? { headers: { range: `bytes=${range.start}-${range.end ?? ''}` } } : {}),
        },
      );
    } catch (err) {
      free();
      throw err;
    }
    const { res } = sent;
    const refuse = (why: string | WorkspaceCallError): never => {
      sent.cancel();
      free();
      throw typeof why === 'string' ? badAnswer(why) : why;
    };
    const mtimeMs = headerNumber(res, WORKSPACE_MTIME_HEADER, true);
    if (mtimeMs === null) refuse('no change time');
    if (res.status === 416) {
      const size = Number(/^bytes \*\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1]);
      if (!Number.isSafeInteger(size)) refuse('no size for a part past the end');
      if (!range || range.start < size) refuse('no part, though the part is in the file');
      sent.cancel();
      free();
      return { status: 206, size, mtimeMs: mtimeMs!, body: Readable.from([]) };
    }
    let size: number;
    let expected: number;
    if (res.status === 206) {
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
      if (!m) refuse('no part in a part answer');
      const [start, end] = [Number(m![1]), Number(m![2])];
      size = Number(m![3]);
      if (!range) refuse('a part, though the whole file was asked for');
      if (
        start !== range!.start ||
        end < start ||
        end >= size ||
        (range!.end !== undefined && end > range!.end)
      )
        refuse('another part than the one asked for');
      expected = end - start + 1;
    } else if (res.status === 200) {
      if (range && range.start > 0) refuse('the whole file, though a part was asked for');
      size = headerNumber(res, 'content-length') ?? NaN;
      expected = range?.end !== undefined ? Math.min(size, range.end + 1) : size;
      if (range?.end !== undefined && size > range.end + 1) refuse('more than the part asked for');
    } else {
      return refuse(`status ${res.status}`);
    }
    if (!Number.isSafeInteger(size) || size < 0) refuse('no file size');
    const length = headerNumber(res, 'content-length');
    if (length !== null && length !== expected) refuse('a length that is not the part asked for');
    if (opts.maxBytes !== undefined && expected > opts.maxBytes)
      refuse(
        new WorkspaceCallError(
          'too_big',
          `${workspaceText(path)} is bigger than ${opts.maxBytes} bytes`,
        ),
      );
    const body = sent.body(expected);
    body.once('close', free);
    return { status: res.status, size, mtimeMs: mtimeMs!, body };
  }

  /** A whole file, up to `maxBytes` (bigger answers `too_big`). */
  async readBytes(
    path: string,
    maxBytes: number,
    opts: CallOptions & Within = {},
  ): Promise<{ data: Buffer; size: number; mtimeMs: number }> {
    const file = await this.read(path, { ...opts, maxBytes });
    const chunks: Buffer[] = [];
    for await (const chunk of file.body) chunks.push(chunk as Buffer);
    return { data: Buffer.concat(chunks), size: file.size, mtimeMs: file.mtimeMs };
  }

  /**
   * Saves a file all at once (no half-written files; an existing file keeps its permissions). `exclusive`: refuse
   * when it exists; `mkdirs`: make missing folders; `mode`: the file's permissions (such as 0o644) instead of keeping
   * an existing file's. A streamed body needs a `timeoutMs` long enough for all of it.
   */
  async write(
    path: string,
    body: string | Buffer | Readable,
    opts: CallOptions &
      Within & {
        exclusive?: boolean;
        mkdirs?: boolean;
        mode?: number;
        /** Only if the file is still as Sink last saw it (else `WorkspaceCallError` of kind `changed`). */
        ifMatch?: WorkspaceIfMatch;
      } = {},
  ): Promise<WorkspaceWritten> {
    const q = query({
      path,
      ...within(opts),
      ...(opts.ifMatch ? { ifMatch: JSON.stringify(opts.ifMatch) } : {}),
      ...(opts.exclusive ? { exclusive: '1' } : {}),
      ...(opts.mkdirs ? { mkdirs: '1' } : {}),
      ...(opts.mode !== undefined
        ? { mode: (opts.mode & 0o7777).toString(8).padStart(3, '0') }
        : {}),
    });
    // Sink counts what it sends and checks the Workspace kept exactly that (review M2, finding 7): a streamed body
    // has no declared length the service could check it against.
    let sent =
      typeof body === 'string' ? Buffer.byteLength(body) : Buffer.isBuffer(body) ? body.length : 0;
    const counted =
      body instanceof Readable
        ? Readable.from(
            (async function* () {
              for await (const chunk of body as AsyncIterable<Buffer | string>) {
                sent += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
                yield chunk;
              }
            })(),
          )
        : body;
    const written = await this.json('PUT', `/v1/fs/write?${q}`, asWritten, {
      ...opts,
      body: counted,
      contentType: 'application/octet-stream',
    });
    if (written.size !== sent)
      throw new WorkspaceCallError(
        'failed',
        `The Workspace kept ${written.size} of ${sent} bytes of ${workspaceText(path, 200)}`,
      );
    return written;
  }

  rename(req: WorkspaceRenameRequest, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/fs/rename', asOk, { ...opts, json: req });
  }

  copy(req: WorkspaceCopyRequest, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/fs/copy', asOk, { ...opts, json: req });
  }

  delete(req: WorkspaceDeleteRequest, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/fs/delete', asOk, { ...opts, json: req });
  }

  mkdir(req: WorkspaceMkdirRequest, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/fs/mkdir', asOk, { ...opts, json: req });
  }

  /** Where paths really lead (null: outside the workspace folders, or unreadable), in the same order. */
  async realpaths(paths: string[], opts?: CallOptions): Promise<Array<string | null>> {
    const out: Array<string | null> = [];
    for (let i = 0; i < paths.length; i += WORKSPACE_REALPATH_MAX) {
      const part = paths.slice(i, i + WORKSPACE_REALPATH_MAX);
      out.push(
        ...(await this.json('POST', '/v1/fs/realpath', (value) => asRealPaths(value, part.length), {
          ...opts,
          json: { paths: part },
          maxBytes: part.length * 8200 + 1024,
        })),
      );
    }
    return out;
  }

  /** The size and time of each picture, in the same order; null for what is no picture. Any full path may be asked. */
  async pictures(paths: string[], opts?: CallOptions): Promise<WorkspacePictures['pictures']> {
    if (paths.length === 0) return [];
    return this.json('POST', '/v1/fs/pictures', (value) => asPictures(value, paths.length), {
      ...opts,
      json: { paths },
    });
  }

  /** Whether the Workspace's user can run each file (links followed), in the same order. Any path may be asked. */
  async runnable(paths: string[], opts?: CallOptions): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < paths.length; i += WORKSPACE_RUNNABLE_MAX) {
      const part = paths.slice(i, i + WORKSPACE_RUNNABLE_MAX);
      out.push(
        ...(await this.json(
          'POST',
          '/v1/programs/runnable',
          (value) => asRunnable(value, part.length),
          {
            ...opts,
            json: { paths: part },
            maxBytes: part.length * 8 + 1024,
          },
        )),
      );
    }
    return out;
  }

  async du(path: string, opts?: CallOptions): Promise<number> {
    return (await this.json('GET', `/v1/fs/du?${query({ path })}`, asDiskUsage, opts)).bytes;
  }

  disk(path: string, opts?: CallOptions): Promise<WorkspaceDiskSpace> {
    return this.json('GET', `/v1/disk?${query({ path })}`, asDiskSpace, opts);
  }

  processes(opts?: CallOptions): Promise<WorkspaceProcesses> {
    return this.json('GET', '/v1/processes', asProcesses, {
      ...opts,
      maxBytes: PROGRAMS_MAX_BYTES,
    });
  }

  /** The system packages of the agents' box, as the box tells it (docs/WORK/M5-PLAN.md). */
  packages(opts?: CallOptions): Promise<WorkspacePackages> {
    return this.json('GET', '/v1/packages', asPackages, opts);
  }

  ports(opts?: CallOptions): Promise<WorkspacePorts> {
    return this.json('GET', '/v1/ports', asPorts, { ...opts, maxBytes: PROGRAMS_MAX_BYTES });
  }

  /**
   * A zip of folders and files, streamed while it is made. The answer starts once the list of files is known, which
   * can take a while for a big folder: the time limit is the call's (default 30 s) unless `timeoutMs` says more.
   */
  async zip(req: WorkspaceZipRequest, opts: CallOptions = {}): Promise<WorkspaceZipResult> {
    const sent = await this.streamed('POST', '/v1/fs/zip', {
      ...opts,
      body: JSON.stringify(req),
      contentType: 'application/json',
    });
    const totalBytes = headerNumber(sent.res, WORKSPACE_ZIP_TOTAL_HEADER);
    const skipped = headerNumber(sent.res, WORKSPACE_ZIP_SKIPPED_HEADER);
    if (totalBytes === null || skipped === null || !sent.res.body) {
      sent.cancel();
      throw badAnswer('no zip size');
    }
    // A zip's size is known only once made: no count, but a zip that stops coming ends (finding 3).
    return { totalBytes, skipped, body: sent.body(null) };
  }

  zipProgress(id: string, opts?: CallOptions): Promise<WorkspaceZipProgress> {
    return this.json('GET', `/v1/fs/zip-progress?${query({ id })}`, asZipProgress, opts);
  }

  // ---- Programs --------------------------------------------------------------------------------------------------

  programs(opts?: CallOptions): Promise<WorkspaceProgram[]> {
    return this.json('GET', '/v1/programs', asPrograms, {
      ...opts,
      maxBytes: PROGRAMS_MAX_BYTES,
    }).then((answer) => answer.programs);
  }

  /** Starts a program that keeps running. Its input and output go over `connect`. Never retried by itself. */
  start(req: WorkspaceProgramStart, opts?: CallOptions): Promise<WorkspaceProgram> {
    return this.json('POST', '/v1/programs', asProgram, { ...opts, json: req });
  }

  signal(id: string, signal: WorkspaceSignal, opts?: CallOptions): Promise<WorkspaceProgram> {
    return this.json('POST', '/v1/programs/signal', asProgram, { ...opts, json: { id, signal } });
  }

  /** A polite stop, then a forced one after `graceMs`, for the program's whole group. */
  stop(id: string, graceMs?: number, opts?: CallOptions): Promise<WorkspaceProgram> {
    return this.json('POST', '/v1/programs/stop', asProgram, {
      ...opts,
      json: { id, ...(graceMs === undefined ? {} : { graceMs }) },
    });
  }

  /** Each program the Workspace keeps track of, with every process of its family still running (issue 217). */
  families(opts?: CallOptions): Promise<WorkspaceFamilies> {
    return this.json('GET', '/v1/programs/families', asFamilies, {
      ...opts,
      maxBytes: PROGRAMS_MAX_BYTES,
    });
  }

  /** Stops one process of a program's family (`pid`), or the whole family, also of a program Sink forgot. */
  stopProcess(req: WorkspaceStopProcess, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/programs/stop-process', asOk, { ...opts, json: req });
  }

  /** Takes back a start Sink gave up waiting for (`startId` of `start`): its program is stopped, or never starts. */
  abandon(startId: string, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/programs/abandon', asOk, { ...opts, json: { startId } });
  }

  forget(id: string, opts?: CallOptions): Promise<void> {
    return this.json('POST', '/v1/programs/forget', asOk, { ...opts, json: { id } });
  }

  /**
   * Runs a program to its end and gives all its output. The call's time limit is the program's own plus a margin,
   * so the service says "timed out" itself.
   */
  run(req: WorkspaceRunRequest, opts: CallOptions = {}): Promise<WorkspaceRunResult> {
    const maxBytes = req.maxBytes ?? WORKSPACE_RUN_DEFAULT_MAX_BYTES;
    const programMs = req.timeoutMs ?? WORKSPACE_RUN_DEFAULT_TIMEOUT_MS;
    return this.json('POST', '/v1/run', (v) => asRunResult(v, maxBytes), {
      ...opts,
      json: req,
      timeoutMs: opts.timeoutMs ?? programMs + 15_000,
      // Both streams as base64 plus the rest of the answer.
      maxBytes: Math.ceil((2 * maxBytes) / 3) * 4 + WORKSPACE_JSON_MAX_BYTES,
    });
  }

  // ---- Live connections ------------------------------------------------------------------------------------------

  /** A program's input and output, reconnecting by itself from the last byte it had (section 5.3). */
  connect(id: string, opts: ProgramConnectionOptions): ProgramConnection {
    return new ProgramConnection(this, id, opts);
  }

  /** Changes in a folder, reconnecting by itself (and then saying "something changed", as it can't know what). */
  watch(path: string, opts: WatchOptions): WatchConnection {
    return new WatchConnection(this, path, opts);
  }

  /** The `ws:` address of a live connection. */
  /**
   * A browser's request for a program's port, passed on through the service (`/forward/<port>/…`, Preview and dsh's
   * page). The token goes in its own header, so the browser's own headers reach the program as sent. An answer that
   * carries the service's protocol header is the service's own (nothing listens there, or it refused); every other
   * answer is the program's, as it gave it.
   */
  forward(
    port: number,
    pathAndQuery: string,
    method: string,
    headers: http.OutgoingHttpHeaders,
  ): http.ClientRequest {
    const target = `${this.endpoint.url}/forward/${port}${pathAndQuery.startsWith('/') ? '' : '/'}${pathAndQuery}`;
    const send = target.startsWith('https:') ? https.request : http.request;
    return send(target, {
      method,
      headers: {
        ...headers,
        [WORKSPACE_TOKEN_HEADER]: this.endpoint.token,
        [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
      },
      setHost: false,
    });
  }

  liveUrl(pathAndQuery: string): string {
    return `${this.endpoint.url.replace(/^http/, 'ws')}${pathAndQuery}`;
  }
}

function checkEndpoint(endpoint: WorkspaceEndpoint): WorkspaceEndpoint {
  const url = new URL(endpoint.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error(
      `The workspace address must start with http:// or https://, not ${url.protocol}`,
    );
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    throw new Error('The workspace address must be only scheme, host and port');
  return { url: url.origin, token: endpoint.token };
}

/** A folder the path must stay inside, links resolved (the project folder): see the protocol. */
export interface Within {
  within?: string;
}

function within(opts: Within): { within?: string } {
  return opts.within === undefined ? {} : { within: opts.within };
}

export function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

function causeOf(err: unknown): string {
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err));
}

/** A header that must be a whole number (or, with `decimal`, any number); null when missing or not one. */
function headerNumber(res: Response, name: string, decimal = false): number | null {
  const text = res.headers.get(name);
  if (text === null || !(decimal ? /^\d{1,16}(\.\d{1,9})?$/ : /^\d{1,16}$/).test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && (decimal || Number.isSafeInteger(n)) ? n : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw badAnswer('not JSON');
  }
}

/** Reads a body as text, refusing more than `maxBytes`. */
export async function readText(res: Response, maxBytes: number): Promise<string> {
  const declared = headerNumber(res, 'content-length');
  if (declared !== null && declared > maxBytes) {
    await res.body?.cancel();
    throw tooBigAnswer(maxBytes);
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let part: ReadableStreamReadResult<Uint8Array>;
    try {
      part = await reader.read();
    } catch (err) {
      throw workspaceDown(causeOf(err));
    }
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooBigAnswer(maxBytes);
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function tooBigAnswer(maxBytes: number): WorkspaceCallError {
  return new WorkspaceCallError(
    'too_big',
    `The Workspace's answer is bigger than Sink reads (${maxBytes} bytes)`,
  );
}

/** A failed answer as an error, with what the service said in plain words. */
async function failure(res: Response): Promise<WorkspaceCallError> {
  let text = '';
  try {
    text = await readText(res, WORKSPACE_JSON_MAX_BYTES);
  } catch {
    // The status alone then.
  }
  let body: ReturnType<typeof asErrorBody>;
  try {
    body = asErrorBody(JSON.parse(text));
  } catch {
    body = null;
  }
  if (!body)
    return new WorkspaceCallError('failed', `The Workspace answered ${res.status}`, {
      status: res.status,
    });
  if (body.kind === 'version_mismatch') return versionMismatch(body.protocol ?? null, body.build);
  return new WorkspaceCallError(body.kind, workspaceText(body.message), { status: res.status });
}

/** Ends a stream with an error when it gives more than `length` bytes (a service that says one size and sends more). */
/**
 * A streamed answer's body, watched (review M2, finding 3): bytes are counted against `expected` (null: unknown),
 * and while it is read, a wait of `timeoutMs` for more ends it with `timed_out` and cancels the request. A reader
 * that is slow itself (the body is paused) is never timed out for that.
 */
function watchedBody(
  res: Response,
  expected: number | null,
  timeoutMs: number,
  abort: (reason: unknown) => void,
): Readable {
  const source = res.body ? Readable.fromWeb(res.body as WebReadableStream) : Readable.from([]);
  const out = new PassThrough();
  let seen = 0;
  let timer: NodeJS.Timeout | null = null;
  let over = false;
  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const fail = (err: Error) => {
    if (over) return;
    over = true;
    stopTimer();
    abort(err);
    source.destroy();
    out.destroy(err);
  };
  const arm = () => {
    stopTimer();
    timer = setTimeout(
      () =>
        fail(
          new WorkspaceCallError(
            'timed_out',
            `The Workspace stopped sending for ${Math.round(timeoutMs / 1000)} s`,
          ),
        ),
      timeoutMs,
    );
  };
  source.on('data', (chunk: Buffer) => {
    seen += chunk.length;
    if (expected !== null && seen > expected) return fail(badAnswer('more bytes than asked for'));
    if (out.write(chunk)) arm();
    else {
      stopTimer();
      source.pause();
    }
  });
  out.on('drain', () => {
    if (over) return;
    arm();
    source.resume();
  });
  source.on('end', () => {
    if (over) return;
    over = true;
    stopTimer();
    if (expected !== null && seen < expected)
      out.destroy(badAnswer('fewer bytes than it said (cut off)'));
    else out.end();
  });
  source.on('error', (err) => fail(over ? err : (causeOfStream(err) ?? err)));
  out.on('close', () => {
    stopTimer();
    if (!over) {
      over = true;
      abort(new Error('not read to the end'));
      source.destroy();
    }
  });
  arm();
  return out;
}

/** What a broken body says, as a plain Workspace error. */
function causeOfStream(err: unknown): Error | null {
  return err instanceof WorkspaceCallError ? err : null;
}
