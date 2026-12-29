import fs from 'node:fs';
import path from 'node:path';
import {
  createDefaultLayoutState,
  findLayoutProblem,
  migrateLayoutState,
  normalizeLayoutState,
  resetLayoutState,
  type LayoutState,
} from '@sink/shared';
import { writeJsonAtomic } from './fs-utils.js';
import { StoreError } from './store-error.js';

/** Each user's saved layout, one file each in Sink's data folder (moved out of store.ts, 2026-12-26). */
export class UserLayouts {
  private readonly tellDamaged = new Set<string>();
  private readonly unreadable = new Set<string>();

  constructor(
    private readonly dir: string,
    private readonly recordError: (message: string) => void,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  /** The users whose layout Sink keeps, by layout file. */
  files(): string[] {
    try {
      return fs
        .readdirSync(this.dir)
        .filter((n) => n.endsWith('.json'))
        .map((n) => path.join(this.dir, n));
    } catch {
      return [];
    }
  }

  private file(username: string): string {
    return path.join(this.dir, `${Buffer.from(username, 'utf8').toString('base64url')}.json`);
  }

  private load(username: string): LayoutState {
    const filePath = this.file(username);
    let rawText: string;
    try {
      rawText = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return createDefaultLayoutState();
      // The file is there, but can't be read right now. The default layout is
      // shown, and the file stays as it is.
      const msg = `Failed to read layout file for user "${username}": ${
        err instanceof Error ? err.message : String(err)
      }`;
      console.error(`[sink:store] ${msg}`);
      this.recordError(msg);
      this.tellDamaged.add(username);
      this.unreadable.add(username);
      return createDefaultLayoutState();
    }
    this.unreadable.delete(username);

    const result = migrateLayoutState(rawText);
    const damaged =
      result.wasCorrupt ||
      (!result.migratedFromV1 && findLayoutProblem(JSON.parse(rawText)) !== null);

    if (damaged) {
      const backup = `${filePath}.damaged-${Date.now()}`;
      let kept = true;
      try {
        fs.copyFileSync(filePath, backup, fs.constants.COPYFILE_EXCL);
      } catch {
        kept = false;
      }
      const msg = kept
        ? `Saved layout for user "${username}" could not be read. A copy was kept as ${path.basename(backup)}.`
        : `Saved layout for user "${username}" could not be read, and no copy could be kept.`;
      console.error(`[sink:store] ${msg}`);
      this.recordError(msg);
      this.tellDamaged.add(username);
      if (!kept) {
        this.unreadable.add(username);
        return createDefaultLayoutState();
      }
      const recovered: LayoutState = {
        ...createDefaultLayoutState(),
        updatedAt: new Date().toISOString(),
        // A device still holding the old revision must not write over this.
        revision: Date.now(),
      };
      writeJsonAtomic(filePath, recovered);
      return recovered;
    }

    if (result.migratedFromV1) {
      const upgraded: LayoutState = {
        ...result.layout,
        updatedAt: new Date().toISOString(),
      };
      writeJsonAtomic(filePath, upgraded);
      return upgraded;
    }

    return result.layout;
  }

  get(username: string): LayoutState {
    return this.load(username);
  }

  getForBootstrap(username: string): { layout: LayoutState; layoutWasCorrupt: boolean } {
    const layout = this.load(username);
    const layoutWasCorrupt = this.tellDamaged.has(username);
    if (layoutWasCorrupt) {
      this.tellDamaged.delete(username);
    }
    return { layout, layoutWasCorrupt };
  }

  /**
   * Saves a whole layout. `baseRevision` is the revision the device started
   * from: when another device saved since, nothing is written and the caller
   * gets the newer layout to put its changes on.
   */
  save(
    username: string,
    raw: unknown,
    opts: { baseRevision?: number; saveId?: string } = {},
  ): { saved: boolean; layout: LayoutState } {
    const problem = findLayoutProblem(raw);
    if (problem) throw new StoreError(problem, 400);

    const current = this.load(username);
    if (opts.baseRevision !== undefined && opts.baseRevision !== (current.revision ?? 0)) {
      return { saved: false, layout: current };
    }

    const next: LayoutState = {
      ...normalizeLayoutState(raw as LayoutState),
      updatedAt: new Date().toISOString(),
      revision: (current.revision ?? 0) + 1,
    };
    delete next.saveId;
    if (opts.saveId) next.saveId = opts.saveId;
    this.write(username, next);
    return { saved: true, layout: next };
  }

  reset(username: string): LayoutState {
    const current = this.load(username);
    const next: LayoutState = {
      ...resetLayoutState(current),
      updatedAt: new Date().toISOString(),
      revision: (current.revision ?? 0) + 1,
    };
    delete next.saveId;
    this.write(username, next);
    return next;
  }

  private write(username: string, layout: LayoutState): void {
    if (this.unreadable.has(username)) {
      throw new StoreError(
        "The saved layout can't be read right now, so it was not saved over.",
        503,
      );
    }
    writeJsonAtomic(this.file(username), layout);
    this.tellDamaged.delete(username);
  }
}
