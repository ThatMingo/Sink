// Which names in a reply are files of the project (CHAT.md, "Links"): only those become links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { runGit } from '../src/git.js';
import { findNamedFiles, NAMED_FILES_MAX } from '../src/named-files.js';

let base = '';
let project = '';
const put = (rel: string) => {
  const file = path.join(project, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
};

before(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-named-'));
  project = path.join(base, 'game');
  fs.mkdirSync(project);
  for (const rel of [
    'README.md',
    'Makefile',
    'docs/README.md',
    'scripts/player.gd',
    'scenes/a/enemy.gd',
    'scenes/b/enemy.gd',
    'scenes/my level.tscn',
    'tools/main',
    'node_modules/thing/index.js',
    'build/out.js',
    '.github/workflows/checks.yml',
  ])
    put(rel);
  fs.writeFileSync(path.join(project, '.gitignore'), 'build/\n');
  fs.writeFileSync(path.join(base, 'secret.txt'), 'x');
  fs.symlinkSync(path.join(base, 'secret.txt'), path.join(project, 'secret.txt'));
  assert.ok((await runGit(project, ['init'])).ok);
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

test('a path from the top of the project, and a name that only one file has', async () => {
  assert.deepEqual(
    await findNamedFiles(project, [
      'scripts/player.gd',
      'player.gd',
      'a/enemy.gd',
      'my level.tscn',
      'Makefile',
      'checks.yml',
      `${project}/scripts/player.gd`,
    ]),
    {
      'scripts/player.gd': 'scripts/player.gd',
      'player.gd': 'scripts/player.gd',
      'a/enemy.gd': 'scenes/a/enemy.gd',
      'my level.tscn': 'scenes/my level.tscn',
      Makefile: 'Makefile',
      'checks.yml': '.github/workflows/checks.yml',
      [`${project}/scripts/player.gd`]: 'scripts/player.gd',
    },
  );
});

test('the file at the top wins over one with the same name further down', async () => {
  assert.deepEqual(await findNamedFiles(project, ['README.md']), { 'README.md': 'README.md' });
});

test('no file, a folder, a name that several files have, a plain word: nothing', async () => {
  assert.deepEqual(
    await findNamedFiles(project, [
      'gone.gd',
      'layer.gd',
      'scripts',
      'scripts/',
      'enemy.gd',
      'main',
      '',
      '.',
      '__proto__',
      'x'.repeat(5000),
      `${'x'.repeat(300)}.gd`,
    ]),
    {},
  );
});

test('nothing outside the project, and nothing found in node_modules or a folder Git ignores', async () => {
  assert.deepEqual(
    await findNamedFiles(project, [
      '../secret.txt',
      'secret.txt',
      '/etc/passwd',
      `${base}/secret.txt`,
      'index.js',
      'out.js',
    ]),
    {},
  );
  // Named with its whole path it is a file of the project like any other.
  assert.deepEqual(await findNamedFiles(project, ['build/out.js']), {
    'build/out.js': 'build/out.js',
  });
});

test('too many names at once are refused', async () => {
  const names = Array.from({ length: NAMED_FILES_MAX + 1 }, (_, i) => `f${i}.ts`);
  await assert.rejects(findNamedFiles(project, names), { statusCode: 400 });
});
