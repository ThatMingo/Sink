import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BACKUPS_DIR, BACKUPS_KEPT, backupBeforeNewBuild } from '../src/backups.js';

// Going public, step 13 (review A finding 1): a copy of Sink's own files before a new version first saves them.

function dataDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-backups-'));
  return d;
}
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 16, 8, minutes, 0));

describe('A backup before a new version saves (step 13)', () => {
  it('does nothing without a build id (a development copy)', () => {
    const d = dataDir();
    fs.writeFileSync(path.join(d, 'settings.json'), '{}');
    assert.deepEqual(backupBeforeNewBuild(d, undefined), { kind: 'no-build' });
    assert.deepEqual(backupBeforeNewBuild(d, '  '), { kind: 'no-build' });
    assert.ok(!fs.existsSync(path.join(d, BACKUPS_DIR)));
  });

  it('a fresh Sink has nothing to keep; the same build again copies nothing', () => {
    const d = dataDir();
    fs.writeFileSync(path.join(d, 'session-secret'), 'x');
    assert.equal(backupBeforeNewBuild(d, 'aaa', at(0)).kind, 'first-start');
    fs.writeFileSync(path.join(d, 'settings.json'), '{"providers":[]}');
    assert.equal(backupBeforeNewBuild(d, 'aaa', at(1)).kind, 'same-build');
    assert.ok(!fs.existsSync(path.join(d, BACKUPS_DIR)));
  });

  it('copies the settings and keys, as they were, before a new build changes them', () => {
    const d = dataDir();
    fs.writeFileSync(path.join(d, 'settings.json'), '{"providers":[{"name":"Box"}]}');
    fs.writeFileSync(path.join(d, 'local-server-keys.json'), '{"k":"secret"}');
    fs.mkdirSync(path.join(d, 'sessions'));
    fs.writeFileSync(path.join(d, 'sessions', 'one.json'), '{}');
    const first = backupBeforeNewBuild(d, 'aaa', at(0));
    assert.equal(first.kind, 'backed-up');
    const second = backupBeforeNewBuild(d, 'bbb', at(5));
    assert.equal(second.kind, 'backed-up');
    if (second.kind !== 'backed-up') return;
    assert.match(path.basename(second.folder), /^aaa-2026-12-16-080500$/);
    assert.equal(
      fs.readFileSync(path.join(second.folder, 'settings.json'), 'utf8'),
      '{"providers":[{"name":"Box"}]}',
    );
    assert.ok(fs.existsSync(path.join(second.folder, 'local-server-keys.json')));
    assert.ok(!fs.existsSync(path.join(second.folder, 'sessions')), 'chat folders are not copied');
    assert.ok(!fs.existsSync(path.join(second.folder, 'last-build')));
    assert.equal(fs.readFileSync(path.join(d, 'last-build'), 'utf8').trim(), 'bbb');
    assert.equal((fs.statSync(path.join(second.folder)).mode & 0o777).toString(8), '700');
  });

  it('keeps the newest copies only', () => {
    const d = dataDir();
    fs.writeFileSync(path.join(d, 'settings.json'), '{}');
    for (let i = 0; i < BACKUPS_KEPT + 3; i += 1) backupBeforeNewBuild(d, `b${i}`, at(i));
    const kept = fs.readdirSync(path.join(d, BACKUPS_DIR)).sort();
    assert.equal(kept.length, BACKUPS_KEPT);
    assert.ok(kept.at(-1)!.endsWith('-080700'), kept.join(','));
    assert.ok(!kept.some((k) => k.endsWith('-080000')));
  });

  it('a build id is made safe for a folder name', () => {
    const d = dataDir();
    fs.writeFileSync(path.join(d, 'settings.json'), '{}');
    fs.writeFileSync(path.join(d, 'last-build'), '../../etc x\n');
    const r = backupBeforeNewBuild(d, 'new', at(0));
    assert.equal(r.kind, 'backed-up');
    if (r.kind === 'backed-up') assert.equal(path.dirname(r.folder), path.join(d, BACKUPS_DIR));
  });
});
