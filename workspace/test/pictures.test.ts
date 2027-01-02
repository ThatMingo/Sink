import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, it } from 'node:test';
import { WORKSPACE_PICTURES_MAX, type WorkspacePictures } from '@sink/shared';
import { startService, type Running } from './helpers.js';

const PNG = Buffer.from('\x89PNG\r\n\x1a\n the rest', 'latin1');
let ws: Running;
let out: string;
before(async () => {
  ws = await startService();
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-outside-'));
});
after(async () => {
  await ws.close();
  fs.rmSync(out, { recursive: true, force: true });
});

it('opens for a picture anywhere, and for nothing else out there', async () => {
  const p = (name: string) => path.join(out, name);
  fs.writeFileSync(p('a shot.png'), PNG);
  fs.writeFileSync(p('logo.svg'), '<?xml version="1.0"?>\n<svg xmlns="x"/>');
  fs.writeFileSync(p('secret.png'), 'password');
  fs.writeFileSync(p('secret.svg'), 'password');
  fs.writeFileSync(p('notes.txt'), '<svg ');
  fs.symlinkSync(p('a shot.png'), p('link.png'));
  fs.symlinkSync(p('notes.txt'), p('link-to-notes.png'));
  fs.mkdirSync(p('folder.png'));
  execFileSync('mkfifo', [p('pipe.png')]);
  const good = ['a shot.png', 'logo.svg', 'link.png'];
  const bad = [
    'secret.png',
    'secret.svg',
    'notes.txt',
    'link-to-notes.png',
    'folder.png',
    'pipe.png',
    'none.png',
  ];
  const ask = (paths: string[]) =>
    ws.call('/v1/fs/pictures', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paths }),
    });
  const { pictures } = (await (await ask([...good, ...bad].map(p))).json()) as WorkspacePictures;
  assert.deepEqual(pictures[0], {
    size: PNG.length,
    mtimeMs: fs.statSync(p('a shot.png')).mtimeMs,
  });
  assert.deepEqual(
    pictures.map((found) => found !== null),
    [...good.map(() => true), ...bad.map(() => false)],
  );
  const read = (file: string) => ws.call(`/v1/fs/picture?path=${encodeURIComponent(file)}`);
  const got = await read(p('link.png'));
  assert.ok(PNG.equals(Buffer.from(await got.arrayBuffer())));
  for (const name of bad) assert.equal((await read(p(name))).status, 404, name);
  assert.equal((await read('relative.png')).status, 404);
  assert.notEqual((await ask(Array(WORKSPACE_PICTURES_MAX + 1).fill('/a.png'))).status, 200);
});
