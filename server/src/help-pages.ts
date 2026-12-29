// The help pages about using Sink (docs/help/), which agents read when the owner asks them about it
// (docs/WORK/HELP-PAGES-PLAN.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the image of the agents' box has them (Dockerfile). */
export const HELP_IN_BOX = '/usr/local/share/sink/help';

/** Sink's own copy, from `server/src` and `server/dist` alike. Only a Sink outside Docker has it. */
const own = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../docs/help');

/** The folder agents find the pages in, or null when this Sink has none for them. */
export function helpPagesFolder(ownBox: boolean): string | null {
  if (ownBox) return HELP_IN_BOX;
  return fs.existsSync(path.join(own, 'README.md')) ? own : null;
}
