import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Attachment } from '@sink/shared';
import { handOffAttachment, removeHandedOffAttachment } from '../src/agents/handoff.js';
import { getCodexHomeDir, getHandOffDir, getHarnessHomeRoot } from '../src/agents/paths.js';
import { createFilesRoots } from '../src/files-roots.js';

/**
 * Batch D step 2 (docs/WORK/WALL-PLAN.md): the harnesses' settings folders are on the agents' side, and files Sink
 * hands to a harness by path get a copy there. (The one-time move of the old folders out of Sink's data folder was
 * taken out in M2f: Core never touches Workspace folders itself.)
 */
let root: string;
let dataDir: string;
let configDir: string;
const saved = process.env.SINK_HARNESS_CONFIG_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-harness-config-'));
  dataDir = path.join(root, 'data', 'sink');
  configDir = path.join(root, 'data', 'harness-config');
  fs.mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
  if (saved === undefined) delete process.env.SINK_HARNESS_CONFIG_DIR;
  else process.env.SINK_HARNESS_CONFIG_DIR = saved;
  fs.rmSync(root, { recursive: true, force: true });
});

function attachment(
  id: string,
  name: string,
  bytes: string,
  kind: Attachment['kind'] = 'image',
): Attachment {
  const dir = path.join(dataDir, 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  const storagePath = path.join(dir, `${id}.bin`);
  fs.writeFileSync(storagePath, bytes);
  return {
    id,
    kind,
    name,
    mimeType: 'image/png',
    sizeBytes: bytes.length,
    storagePath,
    createdAt: '',
  } as Attachment;
}

describe('Harness settings folders on the agents’ side', () => {
  it('stays inside the data folder when no other place is set (Mac, fake Sink, tests)', () => {
    delete process.env.SINK_HARNESS_CONFIG_DIR;
    assert.equal(getHarnessHomeRoot(dataDir), path.join(dataDir, 'harness-home'));
    process.env.SINK_HARNESS_CONFIG_DIR = configDir;
    assert.equal(getCodexHomeDir(dataDir), path.join(configDir, 'codex'));
  });

  it('keeps the harness settings folders private in the Files Panel', async () => {
    process.env.SINK_HARNESS_CONFIG_DIR = configDir;
    fs.mkdirSync(path.join(configDir, 'codex'), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'codex', 'auth.json'), '{}');
    fs.mkdirSync(path.join(root, 'data', 'home'), { recursive: true });
    const roots = createFilesRoots({ projectsDir: path.join(root, 'projects'), dataDir });
    const storage = roots.get('storage')!;
    assert.equal(await roots.isPrivate(storage, 'harness-config/codex/auth.json'), true);
    assert.equal(await roots.isPrivate(storage, 'home'), false);
    fs.symlinkSync(path.join(configDir, 'codex'), path.join(root, 'data', 'home', 'sneaky'));
    assert.equal(
      await roots.isPrivate(storage, 'home/sneaky/auth.json'),
      true,
      'a link into it is private too',
    );
  });
});

describe('Attachments handed to a harness by path', () => {
  it('are left as they are when no other place is set', async () => {
    delete process.env.SINK_HARNESS_CONFIG_DIR;
    const att = attachment('a1', 'photo.png', 'PNG');
    assert.equal((await handOffAttachment(dataDir, att)).storagePath, att.storagePath);
  });

  it('get a copy on the agents’ side, named like the original, removed with the attachment', async () => {
    process.env.SINK_HARNESS_CONFIG_DIR = configDir;
    const att = attachment('a2', 'photo.png', 'PNG-bytes');
    const handed = await handOffAttachment(dataDir, att);
    assert.equal(handed.storagePath, path.join(getHandOffDir(dataDir), 'a2', 'photo.png'));
    assert.equal(fs.readFileSync(handed.storagePath!, 'utf8'), 'PNG-bytes');
    assert.equal(
      (await handOffAttachment(dataDir, att)).storagePath,
      handed.storagePath,
      'a second turn reuses the copy',
    );
    await removeHandedOffAttachment(dataDir, 'a2');
    assert.ok(!fs.existsSync(path.join(getHandOffDir(dataDir), 'a2')));
  });

  it('pasted text is never copied (Sink sends its words itself)', async () => {
    process.env.SINK_HARNESS_CONFIG_DIR = configDir;
    const att = attachment('a3', 'Pasted text', 'hello', 'pasted_text');
    assert.equal((await handOffAttachment(dataDir, att)).storagePath, att.storagePath);
  });

  it('never writes through a link an agent put in the hand-off folder', async () => {
    process.env.SINK_HARNESS_CONFIG_DIR = configDir;
    const victim = path.join(dataDir, 'settings.json');
    fs.writeFileSync(victim, '{"keep":true}');
    const victimDir = path.join(dataDir, 'victim-dir');
    fs.mkdirSync(victimDir);
    fs.mkdirSync(getHandOffDir(dataDir), { recursive: true });
    // A link instead of the attachment's folder, and one instead of the file itself.
    fs.symlinkSync(victimDir, path.join(getHandOffDir(dataDir), 'a4'));
    const att = attachment('a4', 'photo.png', 'PNG-other');
    await handOffAttachment(dataDir, att);
    assert.deepEqual(fs.readdirSync(victimDir), [], 'nothing written into the linked folder');

    fs.rmSync(path.join(getHandOffDir(dataDir), 'a5'), { recursive: true, force: true });
    fs.mkdirSync(path.join(getHandOffDir(dataDir), 'a5'), { recursive: true });
    fs.symlinkSync(victim, path.join(getHandOffDir(dataDir), 'a5', 'photo.png'));
    fs.symlinkSync(victim, path.join(getHandOffDir(dataDir), 'a5', 'photo.png.partial'));
    const att5 = attachment('a5', 'photo.png', 'PNG-x');
    const handed = await handOffAttachment(dataDir, att5);
    assert.equal(fs.readFileSync(victim, 'utf8'), '{"keep":true}', 'Sink’s file is untouched');
    assert.ok(fs.lstatSync(handed.storagePath!).isFile());
    assert.equal(fs.readFileSync(handed.storagePath!, 'utf8'), 'PNG-x');
  });
});
