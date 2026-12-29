import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  SYSTEM_PACKAGES_MAX,
  isPackageName,
  type SystemPackage,
  type SystemPackagesReport,
  type SystemPackagesWanted,
} from '@sink/shared';

/**
 * Keeps the Debian packages of Settings → Workspace installed in the agents' box (docs/WORK/M5-PLAN.md). Runs as root,
 * in the box's helper (helper.ts), never in the workspace service. It takes orders only from Core's file in the
 * read-only settings folder.
 *
 * Each package is handled by itself: one that can't be installed never stops another.
 */
export interface PackagesOptions {
  /** Core's list (`packages.json` in the settings folder). */
  wantedFile: string;
  /** The names that came with the box, one per line, written when the image was built. */
  boxFile: string;
  /** Where this box remembers what the list installed, and says how it went. Gone with the box, like the packages. */
  stateDir: string;
  /** Where apt and dpkg are looked for (tests have their own). */
  binPath?: string;
  /** The longest one package may take. */
  packageMs?: number;
  /** The wait before `apt-get update` is tried again when another one runs. */
  lockRetryMs?: number;
  onLog: (message: string) => void;
}

export const REPORT_FILE = 'packages-report.json';
const OWNED_FILE = 'installed-by-list.json';
const PACKAGE_MS = 20 * 60_000;
const UPDATE_MS = 3 * 60_000;
const ASK_MS = 60_000;
const KILL_AFTER_MS = 10_000;
const MESSAGE_MAX = 500;
const OUTPUT_MAX = 4 * 1024 * 1024;
const LOCK_TRIES = 30;

const NEVER_ASK = [
  // An agent may be installing something right now: wait for it.
  '-o=DPkg::Lock::Timeout=600',
  '-o=Dpkg::Options::=--force-confdef',
  '-o=Dpkg::Options::=--force-confold',
];

interface Ran {
  ok: boolean;
  output: string;
  timedOut: boolean;
}

/** Its reason is for the owner, in plain words. */
class Refused extends Error {}

export class SystemPackagesKeeper {
  private report: SystemPackagesReport = { revision: 0, packages: [] };
  private readonly box: ReadonlySet<string>;
  private readonly owned: Set<string>;
  private running: Promise<void> | null = null;
  /** No new package is begun after this moment, and none works on after it. */
  private until = Infinity;

  constructor(private readonly opts: PackagesOptions) {
    fs.mkdirSync(opts.stateDir, { recursive: true, mode: 0o755 });
    this.box = new Set(readLines(opts.boxFile));
    const owned = readJson(path.join(opts.stateDir, OWNED_FILE));
    this.owned = new Set(Array.isArray(owned) ? owned.filter(isPackageName) : []);
  }

  /**
   * Brings the box in line with Core's list, and goes on until the list stays the same meanwhile. `until`: no new
   * package is begun after this moment, and one that is going on is stopped; the rest is left for the next call. Calls while it works join it.
   */
  apply(until = Infinity): Promise<void> {
    if (this.running) return this.running;
    this.until = until;
    this.running = this.work(until).finally(() => (this.running = null));
    return this.running;
  }

  private async work(until: number): Promise<void> {
    for (;;) {
      const wanted = readWanted(this.opts.wantedFile);
      if (!wanted) {
        this.opts.onLog('the list of system packages can’t be read; nothing is changed');
        return;
      }
      await this.pass(wanted, until);
      const now = readWanted(this.opts.wantedFile);
      if (!now || now.revision === wanted.revision || Date.now() >= until) return;
    }
  }

  private async pass(wanted: SystemPackagesWanted, until: number): Promise<void> {
    const list = new Set(wanted.packages);
    const gone = [...this.owned].filter((name) => !list.has(name));
    this.report = {
      revision: wanted.revision,
      packages: [
        ...wanted.packages.map((name): SystemPackage => ({ name, state: 'waiting' })),
        ...gone.map((name): SystemPackage => ({ name, state: 'removing' })),
      ],
    };
    this.save();

    const missing: string[] = [];
    for (const name of wanted.packages) {
      if (await this.isInstalled(name)) this.there(name);
      else missing.push(name);
    }
    if (!gone.length && !missing.length) return;

    // What an install that was cut off left half done; nothing to do otherwise.
    await this.run(
      'dpkg',
      ['--force-confdef', '--force-confold', '--configure', '-a'],
      this.packageMs,
    );
    await this.apt(['install', '--fix-broken', '--no-remove'], this.packageMs);

    for (const name of gone) {
      if (Date.now() >= until) return;
      try {
        await this.remove(name, list);
        this.drop(name);
      } catch (err) {
        this.fail(name, err);
      }
      // Once, whatever came of it: what is still there is then shown as installed by hand.
      this.owned.delete(name);
      this.saveOwned();
    }

    if (!missing.length) return;
    const offline = await this.update();
    for (const name of missing) {
      if (Date.now() >= until) return;
      this.set(name, 'installing');
      try {
        await this.install(name, offline);
        this.there(name);
      } catch (err) {
        this.fail(name, err);
      }
    }
    // The downloaded files are of no more use.
    await this.run('apt-get', ['clean'], ASK_MS);
  }

  private async install(name: string, offline: string | null): Promise<void> {
    // apt takes some names for something else: `name-` removes a package, and a name it doesn't know may be read as a
    // pattern. So only a package that is called exactly this.
    const shown = await this.run('apt-cache', ['show', '--no-all-versions', name], ASK_MS);
    if (!shown.output.split('\n').includes(`Package: ${name}`))
      throw new Refused(
        offline
          ? `Couldn't download: ${offline}`
          : 'Debian has no package with exactly this name for this machine.',
      );
    // With what Debian recommends beside it, as `sudo apt install` does.
    const done = await this.apt(['install', '--no-remove', name], this.packageMs);
    if (done.ok && (await this.isInstalled(name))) return;
    if (done.timedOut) throw new Refused('It took too long.');
    if (/^E: Packages need to be removed/m.test(done.output)) {
      const would = removals((await this.apt(['install', '--simulate', name], ASK_MS)).output);
      throw new Refused(
        `It doesn't go together with ${would.join(', ') || 'something that is installed'}, so nothing was changed.`,
      );
    }
    const why = errorsOf(done.output);
    throw new Refused(
      /Failed to fetch|Unable to fetch|Unable to connect|Could not resolve/i.test(done.output)
        ? `Couldn't download: ${why}`
        : why,
    );
  }

  /** The package and what only it needed. */
  private async remove(name: string, list: ReadonlySet<string>): Promise<void> {
    if (!(await this.isInstalled(name))) return;
    const plan = await this.apt(['autoremove', '--simulate', name], ASK_MS);
    if (!plan.ok) throw new Refused(`Still installed: ${errorsOf(plan.output)}`);
    const byHand = new Set(await this.manual());
    const needed = removals(plan.output).filter(
      (other) => other !== name && (this.box.has(other) || list.has(other) || byHand.has(other)),
    );
    if (needed.length) throw new Refused(`Still installed, because ${needed.join(', ')} needs it.`);
    const done = await this.apt(['autoremove', name], this.packageMs);
    if (!done.ok || (await this.isInstalled(name)))
      throw new Refused(`Still installed: ${errorsOf(done.output)}`);
  }

  /** Fetches the list of installable packages. Answers with the reason when it couldn't. */
  private async update(): Promise<string | null> {
    for (let i = 1; ; i += 1) {
      const done = await this.run(
        'apt-get',
        ['update', '-q', '-o=APT::Update::Error-Mode=any'],
        UPDATE_MS,
      );
      if (done.ok) return null;
      if (i < LOCK_TRIES && /Could not get lock/.test(done.output)) {
        await new Promise((resolve) => setTimeout(resolve, this.opts.lockRetryMs ?? 2000));
        continue;
      }
      const why = done.timedOut ? 'no answer in time' : errorsOf(done.output);
      this.opts.onLog(`the list of installable packages can't be fetched: ${why}`);
      return why;
    }
  }

  private async isInstalled(name: string): Promise<boolean> {
    const asked = await this.run(
      'dpkg-query',
      ['-W', '-f=${Package} ${db:Status-Status}\\n', name],
      ASK_MS,
    );
    return asked.output.split('\n').includes(`${name} installed`);
  }

  private async manual(): Promise<string[]> {
    return (await this.run('apt-mark', ['showmanual'], ASK_MS)).output.split('\n').filter(Boolean);
  }

  private get packageMs(): number {
    return Math.max(1000, Math.min(this.opts.packageMs ?? PACKAGE_MS, this.until - Date.now()));
  }

  private apt([verb, ...args]: [string, ...string[]], ms: number): Promise<Ran> {
    return this.run('apt-get', [verb, '-y', '-q', ...NEVER_ASK, ...args], ms);
  }

  /**
   * As root, with nothing taken from the box's own surroundings: the home folder there is the agents', and dpkg would
   * read its settings from it.
   */
  private run(command: string, args: string[], ms: number): Promise<Ran> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd: '/',
        env: {
          PATH: this.opts.binPath ?? '/usr/sbin:/usr/bin:/sbin:/bin',
          HOME: '/root',
          LC_ALL: 'C.UTF-8',
          DEBIAN_FRONTEND: 'noninteractive',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        // A group of its own, so a time limit reaches everything it started.
        detached: true,
      });
      let output = '';
      const take = (chunk: string) => (output = `${output}${chunk}`.slice(-OUTPUT_MAX));
      child.stdout.setEncoding('utf8').on('data', take);
      child.stderr.setEncoding('utf8').on('data', take);
      let timedOut = false;
      const kill = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {
          // Already gone.
        }
      };
      let force: NodeJS.Timeout | undefined;
      const limit = setTimeout(() => {
        timedOut = true;
        kill('SIGTERM');
        force = setTimeout(() => kill('SIGKILL'), KILL_AFTER_MS);
      }, ms);
      const end = (ok: boolean) => {
        clearTimeout(limit);
        clearTimeout(force);
        // What a package started in the background may hold the output open: it isn't waited for.
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({ ok: ok && !timedOut, output, timedOut });
      };
      child.once('error', (err) => {
        output += `\nE: ${err.message}`;
        end(false);
      });
      child.once('exit', (code) => setImmediate(() => end(code === 0)));
    });
  }

  private set(name: string, state: SystemPackage['state'], message?: string): void {
    const entry = this.report.packages.find((p) => p.name === name);
    if (!entry) return;
    entry.state = state;
    if (message) entry.message = message;
    this.save();
  }

  private fail(name: string, err: unknown): void {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, MESSAGE_MAX);
    this.opts.onLog(`${name}: ${message}`);
    this.set(name, 'failed', message);
  }

  private drop(name: string): void {
    this.report.packages = this.report.packages.filter((p) => p.name !== name);
    this.save();
  }

  /** What came with the box never becomes the list's, so it never leaves with the list, whoever put it back. */
  private there(name: string): void {
    if (this.box.has(name)) return this.set(name, 'part_of_box');
    if (!this.owned.has(name)) {
      this.owned.add(name);
      this.saveOwned();
    }
    this.set(name, 'installed');
  }

  private saveOwned(): void {
    writeWhole(path.join(this.opts.stateDir, OWNED_FILE), [...this.owned].sort());
  }

  private save(): void {
    writeWhole(path.join(this.opts.stateDir, REPORT_FILE), this.report);
  }
}

/** Core's list, or null when there is none that can be read: then nothing is installed and nothing removed. */
export function readWanted(file: string): SystemPackagesWanted | null {
  const value = readJson(file) as Partial<SystemPackagesWanted> | null;
  if (!value || typeof value !== 'object') return null;
  const { revision, packages } = value;
  if (!Number.isSafeInteger(revision) || !Array.isArray(packages)) return null;
  if (packages.length > SYSTEM_PACKAGES_MAX || !packages.every(isPackageName)) return null;
  return { revision: revision!, packages: [...new Set(packages)] };
}

/** What apt says it would remove. */
function removals(output: string): string[] {
  return [...output.matchAll(/^Remv (\S+)/gm)].map((m) => m[1]!);
}

/** apt's own reasons, on one line. */
function errorsOf(output: string): string {
  const lines = output.split('\n').map((line) => line.trim());
  const errors = lines.filter((line) => /^(E|dpkg):/.test(line));
  const said = (errors.length ? errors : lines.filter(Boolean).slice(-2))
    .map((line) => line.replace(/^E: /, ''))
    .join(' ');
  return said.slice(0, MESSAGE_MAX) || 'apt gave no reason';
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readLines(file: string): string[] {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function writeWhole(file: string, value: unknown): void {
  fs.writeFileSync(`${file}.new`, `${JSON.stringify(value)}\n`, { mode: 0o644 });
  fs.renameSync(`${file}.new`, file);
}
