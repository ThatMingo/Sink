import fs from 'node:fs';
import path from 'node:path';
import {
  SYSTEM_PACKAGES_FILE,
  SYSTEM_PACKAGES_MAX,
  checkPackageName,
  isPackageName,
  type SystemPackagesStatus,
  type SystemPackagesWanted,
  type WorkspacePackages,
} from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';
import { StoreError } from './store.js';

export interface SystemPackagesOptions {
  /** Sink's data folder: the list is kept there. */
  dataDir: string;
  /** The settings folder the agents' box can only read: its helper takes the list from there. */
  configDir: string;
  /** Asks the box how its packages are. */
  ask: () => Promise<WorkspacePackages>;
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void;
}

const FILE = 'system-packages.json';

/**
 * The list of Settings → Workspace → System packages (docs/WORK/M5-PLAN.md). Core only keeps it and hands it over: the
 * helper in the agents' box installs. What the box answers is shown, never trusted: the list is always Core's own.
 */
export class SystemPackages {
  /** Told each package that came on the list. */
  onAdded: ((name: string) => void) | null = null;
  private readonly file: string;
  private wanted: SystemPackagesWanted = { revision: 1, packages: [] };
  /** Why the saved list can't be used. Then nothing is handed over, so nothing is removed because of it. */
  private broken: string | null = null;

  constructor(private readonly opts: SystemPackagesOptions) {
    this.file = path.join(opts.dataDir, FILE);
    try {
      this.wanted = readSaved(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.broken = `Sink's saved list (${FILE}) can't be read`;
        opts.onLog(
          'error',
          `${this.broken}: ${err instanceof Error ? err.message : String(err)}. Its programs stay as they are in the agents' box.`,
        );
        return;
      }
    }
    this.handOver();
  }

  get hasAny(): boolean {
    return this.wanted.packages.length > 0;
  }

  get count(): number {
    return this.wanted.packages.length;
  }

  has(name: string): boolean {
    return this.wanted.packages.includes(name);
  }

  async status(): Promise<SystemPackagesStatus> {
    const { revision, packages } = this.wanted;
    let said: WorkspacePackages = { report: null, byHand: [] };
    let problem = this.broken;
    try {
      said = await this.opts.ask();
    } catch (err) {
      problem ??= err instanceof Error ? err.message : String(err);
    }
    const { report } = said;
    // Before the helper has seen the newest list, an older report still says how the others are.
    const newest = report !== null && report.revision >= revision;
    const onList = new Set(packages);
    const byName = new Map((report?.packages ?? []).map((p) => [p.name, p]));
    const settled = (state: string | undefined) => state === 'installed' || state === 'part_of_box';
    const rest = (report?.packages ?? []).filter((p) => !onList.has(p.name));
    return {
      managed: true,
      problem,
      packages: [
        ...packages.map((name) => {
          const known = byName.get(name);
          return known && known.state !== 'removing' && (newest || settled(known.state))
            ? known
            : { name, state: 'waiting' as const };
        }),
        // Taken off the list, and not gone yet or refused to go.
        ...rest.map((p) => ({
          ...(newest || p.state === 'removing' ? p : { name: p.name, state: 'removing' as const }),
          leaving: true as const,
        })),
      ],
      byHand: said.byHand.filter((name) => !onList.has(name)),
    };
  }

  add(typed: unknown): void {
    const read = checkPackageName(typeof typed === 'string' ? typed : '');
    if ('error' in read) throw new StoreError(read.error, 400);
    const { packages } = this.wanted;
    if (packages.includes(read.name)) return;
    if (packages.length >= SYSTEM_PACKAGES_MAX)
      throw new StoreError(`The list holds ${SYSTEM_PACKAGES_MAX} packages at most.`, 400);
    this.save([...packages, read.name].sort());
    this.onAdded?.(read.name);
  }

  remove(name: unknown): void {
    const { packages } = this.wanted;
    if (packages.some((p) => p === name)) this.save(packages.filter((p) => p !== name));
  }

  /** The same list again: the helper tries what isn't there. */
  retry(): void {
    this.save(this.wanted.packages);
  }

  private save(packages: string[]): void {
    if (this.broken) throw new StoreError(`${this.broken}, so it can't be changed.`, 500);
    const next = { revision: this.wanted.revision + 1, packages };
    writeFileAtomic(this.file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    this.wanted = next;
    this.handOver();
  }

  private handOver(): void {
    writeFileAtomic(
      path.join(this.opts.configDir, SYSTEM_PACKAGES_FILE),
      `${JSON.stringify(this.wanted)}\n`,
      { mode: 0o644 },
    );
  }
}

function readSaved(text: string): SystemPackagesWanted {
  const { revision, packages } = JSON.parse(text) as Partial<SystemPackagesWanted>;
  if (!Number.isSafeInteger(revision) || !Array.isArray(packages) || !packages.every(isPackageName))
    throw new Error('it is not a list of packages');
  return { revision: revision!, packages };
}
