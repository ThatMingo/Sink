import fsp from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { isPackageName, type SystemPackagesReport, type WorkspacePackages } from '@sink/shared';
import { sendJson } from './http.js';
import { REPORT_FILE, readLines } from './programs/packages.js';
import { runTool } from './programs/tools.js';

/**
 * What the agents' box says of its system packages (docs/WORK/M5-PLAN.md): the helper's own report, passed on, and what
 * was installed without the list. The service itself installs nothing; it isn't root.
 */
export interface PackagesPlace {
  stateDir: string;
  boxFile: string;
}

export async function systemPackages(
  place: PackagesPlace | null,
  res: ServerResponse,
): Promise<void> {
  const answer: WorkspacePackages = { report: null, byHand: [] };
  if (place) {
    const [text, manual] = await Promise.all([
      fsp.readFile(path.join(place.stateDir, REPORT_FILE), 'utf8').catch(() => 'null'),
      runTool('apt-mark', ['showmanual'], { timeoutMs: 8000, maxBytes: 1024 * 1024 }),
    ]);
    // Replaced whole by the helper, never half written. Core checks what is in it.
    answer.report = JSON.parse(text) as SystemPackagesReport | null;
    const known = new Set([
      ...readLines(place.boxFile),
      ...(answer.report?.packages ?? []).filter((p) => p.state !== 'failed').map((p) => p.name),
    ]);
    // apt adds the machine's kind to a package of another one (`libc6:i386`): not something the list can hold.
    answer.byHand = manual.split('\n').filter((name) => isPackageName(name) && !known.has(name));
  }
  sendJson(res, 200, answer);
}
