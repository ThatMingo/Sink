import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { checkPackageName, type WorkspacePackages } from '@sink/shared';
import { SystemPackages } from '../src/system-packages.js';
import { asPackages } from '../src/workspace/shapes.js';

// M5 (docs/WORK/M5-PLAN.md): the list is Core's own. The agents' box only gets it handed over and says how it went.

describe('System packages: the list in Core', () => {
  let dir: string;
  let said: WorkspacePackages;
  let asks: () => Promise<WorkspacePackages>;
  const make = () =>
    new SystemPackages({
      dataDir: path.join(dir, 'data'),
      configDir: path.join(dir, 'config'),
      ask: () => asks(),
      onLog: () => {},
    });
  const handed = () =>
    JSON.parse(fs.readFileSync(path.join(dir, 'config', 'packages.json'), 'utf8')) as {
      revision: number;
      packages: string[];
    };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-list-'));
    said = { report: null, byHand: [] };
    asks = async () => said;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('hands the list over at every start and after every change, readable for the box', () => {
    const list = make();
    assert.deepEqual(handed().packages, []);
    list.add(' FFmpeg ');
    list.add('blender');
    assert.deepEqual(handed().packages, ['blender', 'ffmpeg']);
    const { revision } = handed();
    list.retry();
    assert.equal(handed().revision, revision + 1);
    list.remove('ffmpeg');
    fs.rmSync(path.join(dir, 'config'), { recursive: true });
    make();
    assert.deepEqual(handed(), { revision: revision + 2, packages: ['blender'] });
    assert.equal(fs.statSync(path.join(dir, 'config', 'packages.json')).mode & 0o444, 0o444);
  });

  it('refuses what is no package name', () => {
    const list = make();
    for (const name of ['', 'a b', '--purge', '-y', 'ffmpeg/sid', 'x=1', 'a;b', '$(id)', 5, null])
      assert.throws(() => list.add(name), /name/i, String(name));
    assert.deepEqual(handed().packages, []);
    assert.deepEqual(checkPackageName('g++'), { name: 'g++' });
    assert.deepEqual(checkPackageName('libstdc++-14-dev'), { name: 'libstdc++-14-dev' });
  });

  it('a saved list that can’t be read is never handed over as an empty one', async () => {
    make().add('ffmpeg');
    fs.writeFileSync(path.join(dir, 'data', 'system-packages.json'), '{ half');
    const list = make();
    assert.deepEqual(handed().packages, ['ffmpeg']);
    assert.match((await list.status()).problem!, /can't be read/);
    assert.throws(() => list.add('blender'), /can't be read/);
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'system-packages.json'), 'utf8'), '{ half');
  });

  it('shows its own list, with what the box says of it', async () => {
    const list = make();
    list.add('ffmpeg');
    list.add('nosuch');
    const { revision } = handed();
    assert.deepEqual((await list.status()).packages, [
      { name: 'ffmpeg', state: 'waiting' },
      { name: 'nosuch', state: 'waiting' },
    ]);
    said = {
      report: {
        revision,
        packages: [
          { name: 'ffmpeg', state: 'installed' },
          { name: 'nosuch', state: 'failed', message: 'no such package' },
        ],
      },
      byHand: ['blender', 'ffmpeg'],
    };
    const now = await list.status();
    assert.deepEqual(now.packages, said.report!.packages);
    assert.deepEqual(now.byHand, ['blender']);
    // Before the box has seen the next change, an old failure is tried again, and what is there stays there.
    list.remove('ffmpeg');
    list.add('ffmpeg');
    assert.deepEqual((await list.status()).packages, [
      { name: 'ffmpeg', state: 'installed' },
      { name: 'nosuch', state: 'waiting' },
    ]);
  });

  it('what left the list is shown until the box says it is gone', async () => {
    const list = make();
    list.add('ffmpeg');
    said.report = {
      revision: handed().revision,
      packages: [{ name: 'ffmpeg', state: 'installed' }],
    };
    list.remove('ffmpeg');
    assert.deepEqual((await list.status()).packages, [
      { name: 'ffmpeg', state: 'removing', leaving: true },
    ]);
    said.report = { revision: handed().revision, packages: [] };
    assert.deepEqual((await list.status()).packages, []);
  });

  it('says when the box doesn’t answer, and still shows and changes the list', async () => {
    asks = () => Promise.reject(new Error('Workspace not reachable (starting)'));
    const list = make();
    list.add('ffmpeg');
    assert.deepEqual(await list.status(), {
      managed: true,
      problem: 'Workspace not reachable (starting)',
      packages: [{ name: 'ffmpeg', state: 'waiting' }],
      byHand: [],
    });
  });

  it('refuses an answer that isn’t one', () => {
    const ok = { report: { revision: 1, packages: [{ name: 'git', state: 'installed' }] } };
    assert.deepEqual(asPackages({ ...ok, byHand: [], more: 1 }), { ...ok, byHand: [] });
    for (const bad of [
      null,
      {},
      { report: null },
      { report: null, byHand: ['<b>'] },
      { report: { revision: 1, packages: [{ name: 'git', state: 'fine' }] }, byHand: [] },
      { report: { revision: 1, packages: [{ name: '../x', state: 'installed' }] }, byHand: [] },
      { report: { revision: 'x', packages: [] }, byHand: [] },
    ])
      assert.throws(() => asPackages(bad), JSON.stringify(bad));
  });
});
