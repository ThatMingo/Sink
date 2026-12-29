import path from 'node:path';
import { WorkspaceCallError } from './errors.js';
import { workspaceHost } from './host.js';

/** What a path is in the Workspace, links followed. */
export interface WorkspaceThing {
  type: 'file' | 'directory' | 'other';
  size: number;
}

/**
 * Looks at a path in the Workspace: null when it isn't there, or is a link that leads nowhere or out of the workspace
 * folders (and `within`, when given). Other failures (the Workspace can't be reached) are thrown.
 */
export async function lookAt(abs: string, within?: string): Promise<WorkspaceThing | null> {
  const { client } = await workspaceHost();
  try {
    const st = await client.stat(abs, within ? { within } : {});
    const seen = st.type === 'symlink' ? st.target : st;
    if (!seen) return null;
    return {
      type: seen.type === 'file' || seen.type === 'directory' ? seen.type : 'other',
      size: seen.size,
    };
  } catch (err) {
    if (
      err instanceof WorkspaceCallError &&
      (err.kind === 'not_found' || err.kind === 'not_allowed')
    )
      return null;
    throw err;
  }
}

/**
 * The first of `paths` that the Workspace's user can run (a file, links followed), or null. Any path in the Workspace
 * may be asked, as any may be started: system programs (a shell, a harness on the `PATH`) live outside the workspace
 * folders.
 */
export async function firstRunnable(paths: readonly string[]): Promise<string | null> {
  const asked = [...new Set(paths.filter((p) => path.isAbsolute(p)))];
  if (!asked.length) return null;
  const { client } = await workspaceHost();
  const runnable = await client.runnable(asked);
  return asked.find((_, i) => runnable[i]) ?? null;
}

/** Full paths for a program name on a `PATH` list, in order; a full path is kept as it is, a relative one dropped. */
export function onPath(program: string, pathList: string | undefined): string[] {
  if (program.includes('/')) return path.isAbsolute(program) ? [program] : [];
  return (pathList ?? '')
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, program));
}
