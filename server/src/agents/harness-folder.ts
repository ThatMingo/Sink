import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';
import { getAgentTempDir } from './paths.js';

/**
 * Sink's harness folder (where Install puts the harness programs with npm) is on the agents' side, in the Workspace.
 * Everything Sink does there itself, besides running npm, goes through the workspace service: making the folder,
 * looking for what an Install left, reading a package's version, removing what npm left behind. Deletes stay inside
 * the harness folder (`within`), so a link an agent put there can't make Sink delete something else.
 */

const isGone = (err: unknown) =>
  err instanceof WorkspaceCallError && (err.kind === 'not_found' || err.kind === 'not_allowed');

/** Makes the harness folder, with a `package.json` of its own so npm installs into it and nowhere above. */
export async function prepareHarnessFolder(prefix: string): Promise<void> {
  const { client } = await workspaceHost();
  await client.mkdir({ path: prefix, recursive: true });
  try {
    await client.write(
      path.join(prefix, 'package.json'),
      `${JSON.stringify({ name: 'sink-harnesses', private: true }, null, 2)}\n`,
      { within: prefix, exclusive: true },
    );
  } catch (err) {
    if (!(err instanceof WorkspaceCallError && err.kind === 'already_exists')) throw err;
  }
}

/** Whether any of `paths` is there (a link counts, even one that leads nowhere: npm's leftovers are links). */
export async function anyInWorkspace(paths: readonly string[]): Promise<boolean> {
  const { client } = await workspaceHost();
  for (const p of paths) {
    try {
      await client.stat(p);
      return true;
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  }
  return false;
}

/**
 * Removes what an Install left in the harness folder (folders with all inside them). Missing ones are fine. Every
 * path is tried; the first failure is thrown afterwards.
 */
export async function removeFromHarnessFolder(
  prefix: string,
  paths: readonly string[],
): Promise<void> {
  const { client } = await workspaceHost();
  let failure: unknown = null;
  for (const p of paths) {
    try {
      await client.delete({ path: p, recursive: true, within: prefix });
    } catch (err) {
      if (!(err instanceof WorkspaceCallError && err.kind === 'not_found')) failure ??= err;
    }
  }
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
}

/** The `version` in an installed package's `package.json`; null when it isn't there or can't be read. */
export async function installedPackageVersion(
  prefix: string,
  packageName: string,
): Promise<string | null> {
  const file = path.join(prefix, 'node_modules', ...packageName.split('/'), 'package.json');
  try {
    const { client } = await workspaceHost();
    const { data } = await client.readBytes(file, 1024 * 1024, { within: prefix });
    const pkg = JSON.parse(data.toString('utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return null;
  }
}

/**
 * Runs `use` with a new empty folder on the agents' side (for a harness check that must not touch the real harness
 * settings), and removes the folder afterwards. It is made by the service, so it belongs to the agents' user.
 */
export async function withAgentTempFolder<T>(
  dataDir: string | undefined,
  name: string,
  use: (folder: string) => Promise<T>,
): Promise<T> {
  const { client } = await workspaceHost();
  const base = dataDir ? getAgentTempDir(dataDir) : os.tmpdir();
  await client.mkdir({ path: base, recursive: true });
  const folder = path.join(base, `${name}-${crypto.randomBytes(6).toString('hex')}`);
  await client.mkdir({ path: folder, within: base });
  try {
    return await use(folder);
  } finally {
    await client.delete({ path: folder, recursive: true, within: base }).catch(() => undefined);
  }
}
