import path from 'node:path';
import { WORKSPACE_TOKEN_MIN_LENGTH } from '@sink/shared';
import type { PackagesPlace } from './packages.js';

/**
 * The service's settings, from its surroundings. The Workspace's start script (root) reads the token from the
 * read-only settings folder and hands it over here (SINK-ARCHITECTURE.md, section 5.2).
 *
 * - The workspace token: read from the service's input when started with `--token-stdin` (what `start.sh` does:
 *   the token then never sits in the service's surroundings, where every program of the same user could read it),
 *   or else from `SINK_WORKSPACE_TOKEN` (tests, a Mac without Docker). Programs never inherit it either way: they get
 *   only the surroundings Core sends.
 * - `SINK_WORKSPACE_ROOTS`: the folders it may work in, separated by `:`.
 * - `SINK_WORKSPACE_LISTEN`: `address:port` to listen on (default `0.0.0.0:7070`: the box's isolated network only,
 *   with no port published). Port 0 takes any free port; the service names it on its first line of output.
 * - `SINK_BUILD`: the image's commit, the same setting Core's image has.
 * - `SINK_WORKSPACE_CGROUP`: the Workspace's control group (a full path under the system's control group folder),
 *   which whoever starts the service gives it: each program then gets its own control group inside it
 *   (programs/containment.ts). Not set: each program is only its own process group (a Mac without Docker).
 * - `SINK_WORKSPACE_STATE` and `SINK_WORKSPACE_BOX_PACKAGES`: the box's helper's notes, and what came with the box
 *   (helper.ts). Not set: no helper, so no system packages (a Mac without Docker).
 */
export interface WorkspaceConfig {
  token: string;
  roots: string[];
  host: string;
  port: number;
  build: string;
  cgroup: string | null;
  packages: PackagesPlace | null;
}

export function readWorkspaceConfig(
  env: NodeJS.ProcessEnv,
  tokenFromStdin?: string,
): WorkspaceConfig {
  const token =
    tokenFromStdin !== undefined ? tokenFromStdin.trim() : (env.SINK_WORKSPACE_TOKEN ?? '');
  if (token.length < WORKSPACE_TOKEN_MIN_LENGTH)
    throw new Error(
      `The workspace token (${tokenFromStdin !== undefined ? 'on the input' : 'SINK_WORKSPACE_TOKEN'}) is missing or shorter than ${WORKSPACE_TOKEN_MIN_LENGTH} characters`,
    );
  const roots = (env.SINK_WORKSPACE_ROOTS ?? '').split(':').filter(Boolean);
  if (roots.length === 0) throw new Error('SINK_WORKSPACE_ROOTS names no folder');
  const listen = env.SINK_WORKSPACE_LISTEN || '0.0.0.0:7070';
  const m = /^(.+):(\d+)$/.exec(listen);
  const port = m ? Number(m[2]) : NaN;
  if (!m || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`SINK_WORKSPACE_LISTEN must be address:port, not ${listen}`);
  return {
    token,
    roots,
    host: m[1]!,
    port,
    build: env.SINK_BUILD || 'dev',
    cgroup: cgroupOf(env.SINK_WORKSPACE_CGROUP),
    packages:
      env.SINK_WORKSPACE_STATE && env.SINK_WORKSPACE_BOX_PACKAGES
        ? { stateDir: env.SINK_WORKSPACE_STATE, boxFile: env.SINK_WORKSPACE_BOX_PACKAGES }
        : null,
  };
}

function cgroupOf(dir: string | undefined): string | null {
  if (!dir) return null;
  if (!path.isAbsolute(dir) || dir.includes('\0'))
    throw new Error('SINK_WORKSPACE_CGROUP must be a full path');
  return path.normalize(dir);
}
