// Plays the helper of the agents' box for Settings → Workspace, without apt: each package takes a second, "nosuch…"
// doesn't exist, "stuck…" can't be removed, "blender" was installed by hand, and git came with the box. A file named
// `down` in its folder makes the box not answer about its packages. The box itself: a file `gone` (nothing there) or
// `frozen` (no answer), and Restart Workspace, which takes two seconds and thaws it.
import fs from 'node:fs';
import path from 'node:path';
import {
  SYSTEM_PACKAGES_FILE,
  WORKSPACE_RESTART_FILE,
  type SystemPackage,
  type SystemPackagesWanted,
  type WorkspacePackages,
} from '@sink/shared';
import { WorkspaceCallError } from '../src/workspace/errors.js';
import type { BoxLooks, WorkspaceHost } from '../src/workspace/host.js';

const STEP_MS = 1000;
const RESTART_MS = 2000;

export class FakePackagesBox implements BoxLooks {
  problem: string | null = null;
  trouble: BoxLooks['trouble'] = null;
  awaySince: number | null = null;
  instance: string | null = 'first';
  restarting = false;
  onLook: (() => void) | null = null;
  private request = '';
  private upAt = 0;
  readonly configDir: string;
  private packages: SystemPackage[] = [];
  private revision = 0;
  private changedAt = 0;
  private readonly byHand = new Set(['blender']);

  constructor(private readonly dir: string) {
    this.configDir = path.join(dir, 'config');
    fs.mkdirSync(this.configDir, { recursive: true });
    this.request = this.readRequest();
    this.look();
    setInterval(() => this.look(), 200).unref();
  }

  /** The workspace service as Sink reaches it in this box: not at all while nothing is there (`gone`). */
  host(service: WorkspaceHost): WorkspaceHost {
    const away = () => this.trouble === 'workspace_down';
    const why = () => (away() ? this.problem : null);
    const trouble = () => (away() ? this.trouble : null);
    return {
      client: service.client,
      roots: service.roots,
      get problem() {
        return why() ?? service.problem;
      },
      get trouble() {
        return trouble();
      },
      ready: async (ms = 30_000) => {
        for (const end = Date.now() + ms; away();) {
          if (Date.now() >= end) throw new Error('The Workspace did not come back');
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await service.ready(ms);
      },
    };
  }

  private readRequest(): string {
    const file = path.join(this.configDir, WORKSPACE_RESTART_FILE);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }

  private look(): void {
    const request = this.readRequest();
    if (request !== this.request) {
      this.request = request;
      this.upAt = Date.now() + RESTART_MS;
      this.instance = request;
      fs.rmSync(path.join(this.dir, 'frozen'), { force: true });
    }
    const there = (name: string) => fs.existsSync(path.join(this.dir, name));
    this.trouble =
      there('gone') || Date.now() < this.upAt
        ? 'workspace_down'
        : there('frozen')
          ? 'timed_out'
          : null;
    this.problem = this.trouble && 'Workspace not reachable';
    this.awaySince = this.trouble ? (this.awaySince ?? Date.now()) : null;
    this.onLook?.();
  }

  async ask(): Promise<WorkspacePackages> {
    if (fs.existsSync(path.join(this.dir, 'down')))
      throw new WorkspaceCallError('workspace_down', 'Workspace not reachable (starting)');
    const wanted = JSON.parse(
      fs.readFileSync(path.join(this.configDir, SYSTEM_PACKAGES_FILE), 'utf8'),
    ) as SystemPackagesWanted;
    if (wanted.revision !== this.revision) {
      const had = new Map(this.packages.map((p) => [p.name, p]));
      this.packages = wanted.packages.map((name) => {
        const before = had.get(name);
        if (before?.state === 'installed') return before;
        if (name === 'git') return { name, state: 'part_of_box' };
        if (this.byHand.delete(name)) return { name, state: 'installed' };
        return { name, state: 'installing' };
      });
      for (const [name, p] of had)
        if (p.state === 'installed' && !wanted.packages.includes(name))
          this.packages.push({ name, state: 'removing' });
      this.revision = wanted.revision;
      this.changedAt = Date.now();
    } else if (Date.now() - this.changedAt > STEP_MS) {
      this.packages = this.packages.flatMap((p): SystemPackage[] => {
        if (p.state === 'installing')
          return p.name.startsWith('nosuch')
            ? [{ ...p, state: 'failed', message: 'Debian has no package with exactly this name.' }]
            : [{ ...p, state: 'installed' }];
        if (p.state !== 'removing') return [p];
        if (!p.name.startsWith('stuck')) return [];
        this.byHand.add(p.name);
        return [{ ...p, state: 'failed', message: 'Still installed, because blender needs it.' }];
      });
    }
    return {
      report: { revision: this.revision, packages: this.packages },
      byHand: [...this.byHand],
    };
  }
}
