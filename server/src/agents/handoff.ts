import fs from 'node:fs';
import path from 'node:path';
import type { Attachment } from '@sink/shared';
import { ensureHarnessSettingsFolder } from './config-files.js';
import { WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';
import { getHandOffDir, getHarnessHomeRoot, legacyHarnessHomeRoot } from './paths.js';

/**
 * Files Sink hands to a harness by path (docs/WORK/WALL-PLAN.md, step 2). Chat attachments are kept in Sink's own
 * data folder, which agents will not be able to open once they run as their own user. Codex (images and files) and
 * ACP agents (file links) are given a path, so they get a copy on the agents' side instead. Claude Code and Pi get the
 * bytes from Sink and need no copy.
 *
 * Without a separate harness config place (the Mac, the fake Sink, tests) nothing is copied: the path is the same as
 * before.
 */
export async function handOffAttachment(dataDir: string, att: Attachment): Promise<Attachment> {
  if (!att.storagePath || att.kind === 'pasted_text') return att;
  if (path.resolve(getHarnessHomeRoot(dataDir)) === path.resolve(legacyHarnessHomeRoot(dataDir)))
    return att;
  if (!/^[a-zA-Z0-9_-]+$/.test(att.id)) return att;
  const root = getHarnessHomeRoot(dataDir);
  const target = path.join(getHandOffDir(dataDir), att.id, safeFileName(att.name));
  await ensureHarnessSettingsFolder({ within: root });
  const { client } = await workspaceHost();
  // Sink's own copy is in Sink's data folder, on Sink's side.
  const size = fs.statSync(att.storagePath).size;
  // Agents can change this folder: only a plain file of the same size counts as the copy (a link is written over),
  // and the Workspace never writes through a link that leads out of the harness settings folder.
  const there = await client.stat(target, { within: root }).catch(() => null);
  if (there?.type === 'file' && there.size === size) return { ...att, storagePath: target };
  const write = () =>
    client.write(target, fs.createReadStream(att.storagePath!), {
      within: root,
      mkdirs: true,
      timeoutMs: 10 * 60_000,
    });
  try {
    await write();
  } catch (err) {
    if (!(err instanceof WorkspaceCallError && err.kind === 'not_allowed')) throw err;
    // A link an agent put on the way leads out: the link goes (never what it leads to), then the copy is made.
    for (const p of [getHandOffDir(dataDir), path.dirname(target), target]) {
      const st = await client.stat(p, { within: root }).catch(() => null);
      if (st?.type === 'symlink') await client.delete({ path: p, within: root });
    }
    await write();
  }
  return { ...att, storagePath: target };
}

/** Removes the hand-off copy when Sink deletes the attachment itself. Never fails (clean-up only). */
export async function removeHandedOffAttachment(dataDir: string, id: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return;
  if (path.resolve(getHarnessHomeRoot(dataDir)) === path.resolve(legacyHarnessHomeRoot(dataDir)))
    return;
  try {
    const { client } = await workspaceHost();
    await client.delete({
      path: path.join(getHandOffDir(dataDir), id),
      recursive: true,
      within: getHarnessHomeRoot(dataDir),
    });
  } catch {
    // Already gone, or left behind; harmless.
  }
}

function safeFileName(name: string): string {
  const base = path
    .basename(name || '')
    .replace(/[\0/\\]/g, '')
    .trim();
  return base && base !== '.' && base !== '..' ? base : 'attachment';
}
