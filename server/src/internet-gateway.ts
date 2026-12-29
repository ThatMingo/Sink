import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  NETWORK_ADDRESSES_MAX,
  checkNetworkAddress,
  isIPv4OrRange,
  isIPv6OrRange,
  type NetworkAddress,
  type NetworkStatus,
} from '@sink/shared';
import { SavedFile, isPlainObject } from './data-files.js';
import { writeFileAtomic } from './fs-utils.js';
import { StoreError } from './store.js';

/**
 * The internet gateway: the one road from the Workspace box to the internet (docs/WORK/M4-PLAN.md). It is Squid, a
 * standard gateway program, which Sink starts, watches and gives its settings. It listens only on the network the
 * agents are on. It passes web, HTTPS and SSH connections to public addresses and refuses private ones, judged by the
 * address a name really leads to. What the owner allows in Settings → Network comes first.
 *
 * Squid reads what hostile programs send, so it runs as Debian's own user for it (`proxy`), with no powers and no way
 * to Sink's data folder.
 */

/** Private and special addresses, never reached unless allowed. In IPv6 also IPv4 hidden inside it. */
export const PRIVATE_ADDRESSES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.168.0.0/16',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/128',
  '::1/128',
  '::ffff:0:0/96',
  '64:ff9b::/96',
  '64:ff9b:1::/48',
  '2002::/16',
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
] as const;

/** Ports open to every public address: web, HTTPS and SSH (Git over SSH). */
export const PUBLIC_PORTS = [80, 443, 22] as const;

export interface SquidSettings {
  /** The inside address and port it listens on. */
  listen: string;
  port: number;
  /** Sink's own box: never reached, whatever is allowed. */
  ownAddresses: readonly string[];
  /** The server's own public addresses (`SINK_HOST_ADDRESSES`). */
  hostAddresses: readonly string[];
  allowed: readonly NetworkAddress[];
}

/** Squid's settings file. Every value in it was checked before (`checkNetworkAddress`, `hostAddressesFromEnv`). */
export function squidConfig(s: SquidSettings): string {
  const anywhere = s.allowed.filter((a) => a.kind === 'any').map((a) => a.port);
  const exact = s.allowed.filter((a) => a.kind !== 'any');
  const listen = s.listen.includes(':') ? `[${s.listen}]` : s.listen;
  return [
    `http_port ${listen}:${s.port}`,
    'visible_hostname sink-network-wall',
    'pid_filename none',
    'pinger_enable off',
    // It passes things on and keeps nothing: no cache, no record of who visited what.
    'cache deny all',
    'cache_mem 0 MB',
    'access_log none',
    'cache_store_log none',
    'cache_log /dev/null',
    'coredump_dir /tmp',
    'via off',
    'forwarded_for delete',
    'httpd_suppress_version_string on',
    'shutdown_lifetime 1 second',
    '',
    `acl own dst ${['127.0.0.0/8', '::1/128', ...s.ownAddresses].join(' ')}`,
    `acl private dst ${PRIVATE_ADDRESSES.join(' ')}`,
    ...(s.hostAddresses.length ? [`acl host dst ${s.hostAddresses.join(' ')}`] : []),
    `acl ports port ${[...new Set([...PUBLIC_PORTS, ...anywhere])].join(' ')}`,
    // An address allowed by number must be asked for by number: a name that leads there and somewhere else besides
    // could otherwise reach the "somewhere else" too.
    'acl number dstdom_regex -n ^[0-9.]+$ ^\\[?[0-9a-fA-F.]*:[0-9a-fA-F:.]*\\]?$',
    // IPv6 addresses by number: nobody needs them, and they are the usual way to hide another address.
    'acl six dstdom_regex -n ^\\[?[0-9a-fA-F.]*:',
    'acl crowd maxconn 1024',
    '',
    'http_access deny own',
    'http_access deny crowd',
    ...exact.flatMap((a, i) => [
      `acl to${i} ${a.kind === 'name' ? 'dstdomain -n' : 'dst'} ${a.host}`,
      `acl at${i} port ${a.port}`,
      `http_access allow ${a.kind === 'name' ? '' : 'number '}to${i} at${i}`,
    ]),
    'http_access deny !ports',
    'http_access deny six',
    'http_access deny private',
    ...(s.hostAddresses.length ? ['http_access deny host'] : []),
    'http_access allow all',
    '',
    'connect_timeout 15 seconds',
    // A model may think for a long time before it says anything.
    'read_timeout 60 minutes',
    '',
  ].join('\n');
}

/** `SINK_HOST_ADDRESSES`: the server's own public addresses, separated by commas or spaces. A wrong one stops Sink. */
export function hostAddressesFromEnv(value: string | undefined): string[] {
  const entries = (value ?? '').split(/[\s,]+/).filter(Boolean);
  for (const entry of entries)
    if (!isIPv4OrRange(entry) && !isIPv6OrRange(entry))
      throw new Error(`SINK_HOST_ADDRESSES: "${entry}" isn't an address or a range.`);
  return entries;
}

/** What Settings → Network works with. */
export interface NetworkWall {
  status(): NetworkStatus;
  /** Replaces the allowed addresses, and answers once the gateway works by them. */
  setAllowed(typed: unknown): Promise<NetworkStatus>;
}

export interface InternetGatewayOptions {
  listen: string;
  port: number;
  ownAddresses: readonly string[];
  hostAddresses: readonly string[];
  /** Sink's data folder: the allowed addresses are kept there. */
  dataDir: string;
  /** Where Squid's settings file goes: a folder its own user can read. */
  runDir: string;
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Squid's command (tests, and the fake Sink, have their own). */
  command?: readonly string[];
}

/** Debian's `setpriv` turns into Debian's user for Squid, with no powers and no way to get any. */
const SQUID = [
  '/usr/bin/setpriv',
  '--reuid=proxy',
  '--regid=proxy',
  '--clear-groups',
  '--inh-caps=-all',
  '--ambient-caps=-all',
  '--no-new-privs',
  '--',
  '/usr/sbin/squid',
];

const RESTART_DELAYS_MS = [500, 1000, 2000, 5000, 15_000];
const STEADY_MS = 60_000;
const START_MS = 15_000;

export class InternetGateway implements NetworkWall {
  private readonly allowedFile: SavedFile<{ allowed?: unknown }>;
  private readonly configFile: string;
  private allowed: NetworkAddress[] = [];
  private child: ChildProcess | null = null;
  private running = false;
  private problem: string | null = 'starting';
  private stopped = false;
  private restarts = 0;
  private timer: NodeJS.Timeout | null = null;
  /** Saves are applied one after the other. */
  private saving: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: InternetGatewayOptions) {
    this.configFile = path.join(opts.runDir, 'squid.conf');
    // Unreadable or damaged: nothing is allowed, which is the safe side, and Sink says so.
    this.allowedFile = new SavedFile<{ allowed?: unknown }>(
      path.join(opts.dataDir, 'network.json'),
      () => ({}),
      isPlainObject,
      (message) =>
        opts.onLog(
          'error',
          `The addresses allowed in Settings → Network can't be read, so none is: ${message}`,
        ),
      0o600,
    );
    try {
      this.allowed = readAllowed(this.allowedFile.readOrEmpty().allowed ?? []);
    } catch (err) {
      opts.onLog(
        'error',
        `The addresses allowed in Settings → Network can't be read, so none is: ${errorText(err)}`,
      );
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  status(): NetworkStatus {
    return {
      managed: true,
      running: this.running,
      problem: this.problem,
      allowed: this.allowed.map((a) => a.text),
      hostAddresses: [...this.opts.hostAddresses],
    };
  }

  /** Starts it, and answers once it listens or once this try failed (it goes on trying by itself). */
  async start(): Promise<void> {
    if (this.stopped) return;
    const startedAt = Date.now();
    let ended: string | null = null;
    try {
      this.writeConfig(this.allowed);
      const [command, ...args] = this.opts.command ?? SQUID;
      const child = spawn(command!, [...args, '-N', '-f', this.configFile], {
        stdio: ['ignore', 'ignore', 'pipe'],
        cwd: '/',
        env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin' },
      });
      this.child = child;
      let last = '';
      child.stderr
        .setEncoding('utf8')
        .on('data', (chunk: string) => (last = `${last}${chunk}`.slice(-2000)));
      const gone = new Promise<void>((resolve) => {
        const end = (why: string) => {
          if (ended !== null) return;
          ended = why;
          resolve();
        };
        child.once('error', (err) => end(err.message));
        child.once('exit', (code, signal) =>
          end(`it stopped (${signal ?? `exit code ${code}`})${last ? `: ${last.trim()}` : ''}`),
        );
      });
      void gone.then(() => {
        if (this.child !== child) return;
        this.child = null;
        this.running = false;
        if (this.stopped) return;
        this.problem = ended;
        this.opts.onLog('error', `The internet gateway: ${ended}`);
        this.restartLater(Date.now() - startedAt >= STEADY_MS);
      });
      for (const end = Date.now() + START_MS; ended === null && !this.stopped;) {
        if (await this.answers()) {
          if (ended !== null) return;
          this.running = true;
          this.problem = null;
          this.opts.onLog('info', `The internet gateway runs (${this.allowed.length} allowed)`);
          return;
        }
        if (Date.now() > end) {
          // Its end is noticed above, and it is started again.
          child.kill('SIGKILL');
          return;
        }
        await pause(50);
      }
    } catch (err) {
      this.problem = errorText(err);
      this.opts.onLog('error', `The internet gateway can't start: ${this.problem}`);
      this.restartLater(false);
    }
  }

  private restartLater(wasSteady: boolean): void {
    if (this.stopped) return;
    if (wasSteady) this.restarts = 0;
    const wait = RESTART_DELAYS_MS[Math.min(this.restarts, RESTART_DELAYS_MS.length - 1)]!;
    this.restarts += 1;
    this.timer = setTimeout(() => void this.start(), wait);
    this.timer.unref();
  }

  setAllowed(typed: unknown): Promise<NetworkStatus> {
    const next = this.saving.then(() => this.apply(readAllowed(typed)));
    this.saving = next.catch(() => undefined);
    return next;
  }

  private async apply(allowed: NetworkAddress[]): Promise<NetworkStatus> {
    // Squid itself says first whether it can work by them: a list it refuses must not stop it.
    const trial = `${this.configFile}.trial`;
    try {
      fs.writeFileSync(trial, this.config(allowed), { mode: 0o644 });
      const [command, ...args] = this.opts.command ?? SQUID;
      await promisify(execFile)(command!, [...args, '-k', 'parse', '-f', trial], {
        timeout: 10_000,
      });
    } catch (err) {
      this.opts.onLog('error', `The internet gateway refuses the new addresses: ${errorText(err)}`);
      throw new StoreError("The internet gateway can't work with these addresses.", 400);
    } finally {
      fs.rmSync(trial, { force: true });
    }
    this.allowedFile.save({ allowed: allowed.map((a) => a.text) });
    this.allowed = allowed;
    this.writeConfig(allowed);
    await this.reload();
    return this.status();
  }

  /**
   * Started anew rather than told to read its settings again: an address that is no longer allowed must also lose the
   * connections it has, and those live on through a reload.
   */
  private async reload(): Promise<void> {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.end();
    this.restarts = 0;
    await this.start();
  }

  private async end(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.running = false;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGKILL');
    await gone;
  }

  private config(allowed: readonly NetworkAddress[]): string {
    return squidConfig({ ...this.opts, allowed });
  }

  private writeConfig(allowed: readonly NetworkAddress[]): void {
    writeFileAtomic(this.configFile, this.config(allowed), { mode: 0o644 });
  }

  private answers(): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.connect({ host: this.opts.listen, port: this.opts.port, timeout: 1000 });
      const done = (yes: boolean) => {
        socket.destroy();
        resolve(yes);
      };
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
      socket.once('timeout', () => done(false));
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.end();
  }
}

/** The list as the screen sends it or the file holds it: each checked and written one way, each once. */
function readAllowed(typed: unknown): NetworkAddress[] {
  if (!Array.isArray(typed)) throw new StoreError('A list of addresses is needed', 400);
  if (typed.length > NETWORK_ADDRESSES_MAX)
    throw new StoreError(`At most ${NETWORK_ADDRESSES_MAX} addresses fit here.`, 400);
  const out = new Map<string, NetworkAddress>();
  for (const one of typed) {
    const read = checkNetworkAddress(typeof one === 'string' ? one : '');
    if ('error' in read) throw new StoreError(read.error, 400);
    out.set(read.text, read);
  }
  return [...out.values()];
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
