// Codex's own words when it fails (owner rule: show the real error).
import { withoutTerminalCodes } from '../../plain-text.js';

/** The end of what Codex wrote as it stopped; empty when it said nothing about it. */
export function codexWords(stderr: string): string {
  // Codex's warning about its helper programs (they can't go in a temporary folder) is never the reason.
  return withoutTerminalCodes(stderr)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/could not create PATH aliases/.test(l))
    .slice(-5)
    .join('\n');
}
