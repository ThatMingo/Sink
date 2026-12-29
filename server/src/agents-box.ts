import crypto from 'node:crypto';
import path from 'node:path';
import {
  WORKSPACE_RESTART_FILE,
  type AgentsBoxStatus,
  type WorkspaceRestartWanted,
} from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';
import type { BoxLooks } from './workspace/host.js';

export interface AgentsBoxOptions {
  looks: BoxLooks;
  /** The settings folder the agents' box can only read: its helper takes the request from there. */
  configDir: string;
  /** Whether System packages has anything on its list, which a new box installs before it answers. */
  hasPackages: () => boolean;
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void;
  now?: () => number;
}

/** One slow answer isn't worth a line on the screen. */
const SILENT_MS = 8_000;
/** The helper gives the service 10 seconds before it forces it (workspace/src/helper.ts). */
const RESTART_MS = 60_000;
/** Longer than the box may take to install its programs first (workspace/src/helper.ts, START_MS). */
const START_WITH_PACKAGES_MIN = 12;
/** With nothing to install, a box that comes at all is there long before this. */
const START_MIN = 6;
/** What Sink asks at its own start waits this long for the box. */
const FIRST_CHECK_MS = 30_000;

const BY_HAND = 'Restart the box “workspace” in Docker (in Dockhand, for example).';

/**
 * How the agents' box is, for the screen, and Restart Workspace (docs/WORK/M5-PLAN.md, part 2). Core only asks: the
 * box's helper ends the workspace service, and Docker starts the box again, with its files kept.
 */
export class AgentsBox {
  /** Told every change. */
  onChange: ((status: AgentsBoxStatus) => void) | null = null;
  /**
   * Another start of the box answers. It may be a new box with none of the old one's harnesses and sign-ins in it, so
   * what Sink remembers of them has to be looked up again.
   */
  onOtherBox: (() => void) | null = null;
  /** Told at every look the box answers: what could not be asked while it was away is asked again then. */
  onAnswer: (() => void) | null = null;
  private seen: string | null = null;
  private readonly since: number;
  private asked: { at: number; instance: string | null } | null = null;
  private failed = false;
  private last: AgentsBoxStatus = { state: 'ready', message: null };
  private readonly now: () => number;

  constructor(private readonly opts: AgentsBoxOptions) {
    this.now = opts.now ?? Date.now;
    this.since = this.now();
    opts.looks.onLook = () => this.update();
    this.update();
  }

  status(): AgentsBoxStatus {
    return this.last;
  }

  restart(): void {
    const wanted: WorkspaceRestartWanted = { id: crypto.randomUUID() };
    writeFileAtomic(
      path.join(this.opts.configDir, WORKSPACE_RESTART_FILE),
      `${JSON.stringify(wanted)}\n`,
      { mode: 0o644 },
    );
    this.asked = { at: this.now(), instance: this.opts.looks.instance };
    this.failed = false;
    this.opts.onLog('info', 'Restart Workspace: the agents’ box was asked to restart');
    this.update();
  }

  private noticeOtherBox(): void {
    const { problem, instance } = this.opts.looks;
    if (problem !== null || instance === this.seen) return;
    // Sink's own check at its start waits this long for the first box (workspace/host.ts).
    const news = this.seen !== null || this.now() - this.since > FIRST_CHECK_MS;
    this.seen = instance;
    if (news) this.onOtherBox?.();
  }

  private update(): void {
    this.noticeOtherBox();
    if (this.opts.looks.problem === null) this.onAnswer?.();
    const next = this.look();
    this.opts.looks.restarting = this.asked !== null;
    if (next.state === this.last.state && next.message === this.last.message) return;
    this.last = next;
    this.onChange?.(next);
  }

  private look(): AgentsBoxStatus {
    const { problem, trouble, awaySince, instance } = this.opts.looks;
    const answers = problem === null;
    if (this.asked) {
      if (answers && instance !== this.asked.instance) {
        this.asked = null;
        this.opts.onLog('info', 'Restart Workspace: the agents’ box is back');
      } else if (trouble !== 'workspace_down' && this.now() - this.asked.at > RESTART_MS) {
        // Still the old one, or still silent. While nothing is there at all, it is on its way up.
        this.asked = null;
        this.failed = true;
        this.opts.onLog('error', `Restart Workspace: the agents’ box did not restart. ${BY_HAND}`);
      }
    }
    // It went after all, or came back as another one.
    if (trouble === 'workspace_down') this.failed = false;
    const failed = this.failed ? `The restart didn’t work. ${BY_HAND}` : null;
    const away = awaySince === null ? 0 : this.now() - awaySince;

    if (answers) return this.asked ? RESTARTING : { state: 'ready', message: failed };
    if (trouble === 'workspace_down') {
      const limit = this.opts.hasPackages() ? START_WITH_PACKAGES_MIN : START_MIN;
      if (away > limit * 60_000)
        return {
          state: 'not_started',
          message: `It has been away for more than ${limit} minutes. ${BY_HAND} If it still doesn’t come, the log of that box says why.`,
        };
      return {
        state: 'starting',
        message: this.opts.hasPackages()
          ? 'After an update of Sink it first installs the programs on your list, which can take some minutes.'
          : null,
      };
    }
    if (this.asked) return RESTARTING;
    if (trouble === 'timed_out') {
      // `ready` until it is sure, unless something else was already said.
      if (away < SILENT_MS) return this.last;
      return { state: 'no_answer', message: failed };
    }
    return { state: 'problem', message: problem };
  }
}

const RESTARTING: AgentsBoxStatus = { state: 'restarting', message: null };
