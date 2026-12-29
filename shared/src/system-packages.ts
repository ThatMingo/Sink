/**
 * Settings → Workspace → System packages (docs/WORK/M5-PLAN.md): Debian packages that Sink installs in the agents' box
 * and installs again whenever that box is new. One rule for what a name may be, for the screen, Core and the box.
 */

export const SYSTEM_PACKAGES_MAX = 200;

/** Debian's own rule for a package's name (Debian Policy, 5.6.7), with room to spare in its length. */
const NAME = /^[a-z0-9][a-z0-9+.-]{1,99}$/;

export function isPackageName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name);
}

/** Reads what a person typed as one package name, or says in plain words what is wrong. */
export function checkPackageName(typed: string): { name: string } | { error: string } {
  const name = typed.trim().toLowerCase();
  if (/[\s,]/.test(name)) return { error: 'One name at a time.' };
  if (!isPackageName(name))
    return { error: 'A Debian package name has only small letters, digits, and + - . in it.' };
  return { name };
}

/** What Core hands to the agents' box: a file in the settings folder that only Core can write. */
export const SYSTEM_PACKAGES_FILE = 'packages.json';
export interface SystemPackagesWanted {
  /** Higher after every change, and after "Try again". */
  revision: number;
  packages: string[];
}

export const SYSTEM_PACKAGE_STATES = [
  'waiting',
  'installing',
  'removing',
  'installed',
  'part_of_box',
  'failed',
] as const;
export type SystemPackageState = (typeof SYSTEM_PACKAGE_STATES)[number];

export interface SystemPackage {
  name: string;
  state: SystemPackageState;
  /** Why it failed. From the agents' box: shown as text, never trusted. */
  message?: string;
}

/** What the box's helper writes down about the list, and the workspace service passes on. */
export interface SystemPackagesReport {
  /** The revision of the list this is about. */
  revision: number;
  packages: SystemPackage[];
}

/** `GET /v1/packages`: the report, and what was installed there without the list. */
export interface WorkspacePackages {
  /** Null until the helper wrote its first report. */
  report: SystemPackagesReport | null;
  /** Installed by hand (`sudo apt install`): gone when the box is made new. */
  byHand: string[];
}

/** What Settings → Workspace shows. */
/** `leaving`: taken off the list, and not gone from the box (yet, or because it can't be removed). */
export interface ListedPackage extends SystemPackage {
  leaving?: true;
}

export interface SystemPackagesStatus {
  /** Sink has an agents' box of its own, so there is something to install in. */
  managed: boolean;
  /** Why the box can't say how its packages are, in plain words. Null: what follows is what it says now. */
  problem: string | null;
  packages: ListedPackage[];
  byHand: string[];
}

// ---- Asked for by an agent, or in the Terminal, with `sink-install <name>` (part 3) ----------------------------------

/** Debian's own page about a package. Trixie is the Debian of the agents' box (Dockerfile). */
export const debianPageOf = (name: string) =>
  `https://packages.debian.org/trixie/${encodeURIComponent(name)}`;

/** Which chat a program in the agents' box belongs to: a mark in its environment that only Core can read. */
export const CHAT_MARK_ENV = 'SINK_CHAT';

/** A question from outside any chat (the Terminal, Run, Test). One from a chat is an approval in that chat. */
export interface PackageQuestion {
  id: string;
  name: string;
}

export interface PackageQuestionsEvent {
  type: 'package_questions_updated';
  questions: PackageQuestion[];
}
