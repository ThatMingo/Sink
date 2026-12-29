import os from 'node:os';
import path from 'node:path';
import { getHarnessHomeRoot, getWorktreesRoot } from '../agents/paths.js';
import type { SinkConfig } from '../config.js';
import { setWorkspaceHost } from './host.js';
import { LocalWorkspace, type LocalWorkspaceOptions } from './local.js';
import { RemoteWorkspace } from './remote.js';

export { WorkspaceClient } from './client.js';
export { WorkspaceCallError, isWorkspaceCallError } from './errors.js';
export { LocalWorkspace } from './local.js';
export { RemoteWorkspace } from './remote.js';
export type { ProgramConnection, WatchConnection, LiveState } from './live.js';

/**
 * The folders the workspace service works in: the projects, the Storage folder the Files Panel shows (the one that
 * holds Sink's data folder; agents can't read Sink's data, as before), the harnesses' settings folders, the
 * installed harness programs, and the agents' home folder (where Claude Code and Pi keep their chats). Every path
 * outside them is refused by the service.
 */
export function workspaceRoots(config: SinkConfig): string[] {
  const all = [
    config.projectsDir,
    config.filesStorageDir ?? path.dirname(config.dataDir),
    getHarnessHomeRoot(config.dataDir),
    getWorktreesRoot(config.dataDir),
    config.harnessesDir,
    os.homedir(),
  ].map((p) => path.resolve(p));
  return [...new Set(all)];
}

/** Connects to the workspace service in its own box (docs/WORK/M4-PLAN.md) and makes it the one programs run in. */
export function connectWorkspace(
  config: SinkConfig,
  at: { url: string; token: string; keep?: () => ReadonlySet<string> },
  onLog: LocalWorkspaceOptions['onLog'],
): RemoteWorkspace {
  const remote = new RemoteWorkspace({
    ...at,
    roots: workspaceRoots(config),
    build: process.env.SINK_BUILD || 'dev',
    onLog,
  });
  setWorkspaceHost(remote);
  return remote;
}

/**
 * Starts the workspace service next to Sink (where it has no box of its own) and makes it the one every program
 * runs in. It starts in the background and keeps trying; programs wait for it (and say "Workspace not reachable" when
 * it doesn't come).
 */
export function startWorkspace(
  config: SinkConfig,
  onLog: LocalWorkspaceOptions['onLog'],
): LocalWorkspace {
  const local = LocalWorkspace.begin({
    roots: workspaceRoots(config),
    build: process.env.SINK_BUILD || 'dev',
    onLog,
  });
  setWorkspaceHost(local);
  return local;
}
