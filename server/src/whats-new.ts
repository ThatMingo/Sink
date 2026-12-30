import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSemver, type VersionNotes, type WhatsNew } from '@sink/shared';

/** In Sink's data folder: the newest version whose notes were shown. */
export const NOTES_SEEN_FILE = 'notes-seen';
/** The first public version. A Sink with saved files but no NOTES_SEEN_FILE ran this one or a later one. */
const FIRST_VERSION = '0.1.0';

/** Every version's notes in CHANGELOG.md, newest first: what stands under each `## 1.4.0`. */
export function versionNotes(changelog: string): VersionNotes[] {
  return changelog
    .split(/^## /m)
    .slice(1)
    .flatMap((part) => {
      const [heading = '', ...rest] = part.split('\n');
      const version = heading.trim();
      const text = rest.join('\n').trim();
      return /^\d+\.\d+\.\d+$/.test(version) && text ? [{ version, text }] : [];
    });
}

/** Sink's own CHANGELOG.md, from `server/src` and `server/dist` alike; empty when this copy has none. */
export function readChangelog(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return fs.readFileSync(path.join(here, '../../CHANGELOG.md'), 'utf8');
  } catch {
    return '';
  }
}

export interface WhatsNewNotesOptions {
  dataDir: string;
  /** The version that runs. */
  version: string;
  changelog: string;
  /** Nothing was saved in this Sink yet, so it was installed, not updated. */
  fresh: boolean;
  /** Settings → General: may the window open by itself? */
  allowed: () => boolean;
}

/** What changed in Sink, and what of it nobody has seen since the update (docs/NEW DOCS/SETTINGS.md, "New versions"). */
export class WhatsNewNotes {
  private readonly notes: VersionNotes[];
  private readonly file: string;
  private seen: string;

  constructor(private readonly opts: WhatsNewNotesOptions) {
    this.notes = versionNotes(opts.changelog);
    this.file = path.join(opts.dataDir, NOTES_SEEN_FILE);
    let saved = '';
    try {
      saved = fs.readFileSync(this.file, 'utf8').trim();
    } catch {
      // Not there yet: a new Sink, or one from before this file.
    }
    this.seen = /^\d+\.\d+\.\d+$/.test(saved) ? saved : FIRST_VERSION;
    if (opts.fresh) this.markSeen();
  }

  status(): WhatsNew {
    // Turned off, an update counts as seen: turning it on again later doesn't bring up old news.
    if (!this.opts.allowed()) this.markSeen();
    return {
      version: this.opts.version,
      notes: this.notes,
      unseen: this.notes.filter((n) => compareSemver(n.version, this.seen) > 0).length,
    };
  }

  /** Never goes back: after an older Sink ran for a while, the same notes don't come again. */
  markSeen(): void {
    const newest = [this.opts.version, ...this.notes.map((n) => n.version)].reduce((a, b) =>
      compareSemver(b, a) > 0 ? b : a,
    );
    const version = /\d+\.\d+\.\d+/.exec(newest)?.[0];
    if (!version || compareSemver(version, this.seen) <= 0) return;
    this.seen = version;
    try {
      fs.writeFileSync(this.file, `${version}\n`, { mode: 0o600 });
    } catch (err) {
      // Not worth stopping Sink: at worst the window opens once more after a restart.
      console.warn(`[sink] Could not save which version's notes were shown: ${String(err)}`);
    }
  }
}
