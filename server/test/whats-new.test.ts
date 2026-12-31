import assert from 'node:assert/strict';
import { describe, it, type TestContext } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { hasSavedFiles } from '../src/backups.js';
import { SinkStore } from '../src/store.js';
import { NOTES_SEEN_FILE, WhatsNewNotes, readChangelog, versionNotes } from '../src/whats-new.js';
import { createTestWorkspace } from './test-helpers.js';

const part = (version: string) => `## ${version}\n\n### New\n\n- What ${version} brings.\n\n`;
const changelog = (...versions: string[]) =>
  `# Changes\n\nIntro.\n\n${versions.map(part).join('')}`;

/** A Sink whose `start` runs a version, as after an update; `world.allowed` is the setting. */
function setUp(t: TestContext) {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const { dataDir } = ws.config;
  const world = { allowed: true };
  const start = (version: string, versions: string[], fresh = false) =>
    new WhatsNewNotes({
      dataDir,
      version,
      changelog: changelog(...versions),
      fresh,
      allowed: () => world.allowed,
    });
  const unseen = (sink: WhatsNewNotes) => {
    const { notes, unseen: count } = sink.status();
    return notes.slice(0, count).map((n) => n.version);
  };
  return { ws, dataDir, world, start, unseen };
}

describe("What's new after an update", () => {
  it('reads each version of CHANGELOG.md, with its smaller headings, and nothing else', () => {
    assert.deepEqual(versionNotes(`${changelog('0.2.0', '0.1.0')}## Later\n\nx\n\n## 0.0.9\n`), [
      { version: '0.2.0', text: '### New\n\n- What 0.2.0 brings.' },
      { version: '0.1.0', text: '### New\n\n- What 0.1.0 brings.' },
    ]);
    assert.deepEqual(versionNotes(''), []);
  });

  it("finds Sink's own notes, also those of the version that runs", () => {
    const { version } = JSON.parse(
      fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    assert.ok(versionNotes(readChangelog()).some((n) => n.version === version));
  });

  it('says nothing in a new Sink, and shows the next version', (t) => {
    const { start, unseen } = setUp(t);
    assert.deepEqual(unseen(start('0.2.0', ['0.2.0', '0.1.0'], true)), []);
    assert.deepEqual(unseen(start('0.2.0', ['0.2.0', '0.1.0'])), []);
    assert.deepEqual(unseen(start('0.3.0', ['0.3.0', '0.2.0', '0.1.0'])), ['0.3.0']);
  });

  it('shows it until it was closed, also after a restart, and then not again', (t) => {
    const { start, unseen } = setUp(t);
    const versions = ['0.2.0', '0.1.0'];
    // Updated from before Sink kept this: there is no file yet.
    assert.deepEqual(unseen(start('0.2.0', versions)), ['0.2.0']);
    const again = start('0.2.0', versions);
    assert.deepEqual(unseen(again), ['0.2.0']);
    again.markSeen();
    assert.deepEqual(unseen(again), []);
    assert.deepEqual(unseen(start('0.2.0', versions)), []);
  });

  it('shows every version that was skipped, newest first', (t) => {
    const { start, unseen } = setUp(t);
    start('0.9.0', ['0.9.0', '0.1.0']).markSeen();
    const skipped = start('0.11.0', ['0.11.0', '0.10.0', '0.9.1', '0.9.0', '0.1.0']);
    assert.deepEqual(unseen(skipped), ['0.11.0', '0.10.0', '0.9.1']);
  });

  it('says nothing in an older version, nor when the same version comes back', (t) => {
    const { start, unseen } = setUp(t);
    start('0.3.0', ['0.3.0', '0.2.0']).markSeen();
    const older = start('0.2.0', ['0.2.0']);
    assert.deepEqual(unseen(older), []);
    older.markSeen();
    assert.deepEqual(unseen(start('0.3.0', ['0.3.0', '0.2.0'])), []);
  });

  it('turned off, it says nothing, and what came meanwhile stays quiet later', (t) => {
    const { world, start, unseen } = setUp(t);
    world.allowed = false;
    const sink = start('0.2.0', ['0.2.0', '0.1.0']);
    assert.deepEqual(unseen(sink), []);
    assert.equal(sink.status().notes.length, 2);
    world.allowed = true;
    assert.deepEqual(unseen(sink), []);
    assert.deepEqual(unseen(start('0.3.0', ['0.3.0', '0.2.0'])), ['0.3.0']);
  });

  it('tells a new Sink from one that was used', (t) => {
    const { ws, dataDir } = setUp(t);
    fs.rmSync(dataDir, { recursive: true, force: true });
    assert.equal(hasSavedFiles(dataDir), false);
    fs.mkdirSync(dataDir, { recursive: true });
    for (const name of ['session-secret', 'last-build', NOTES_SEEN_FILE])
      fs.writeFileSync(path.join(dataDir, name), 'x');
    assert.equal(hasSavedFiles(dataDir), false);
    new SinkStore(ws.config).updateSettings({ general: { detailedLog: true } });
    assert.equal(hasSavedFiles(dataDir), true);
  });

  it('is on for settings saved before it existed, and off stays off', (t) => {
    const { ws, dataDir } = setUp(t);
    const file = path.join(dataDir, 'settings.json');
    new SinkStore(ws.config).updateSettings({ general: { newVersions: false } });
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { general: object };
    fs.writeFileSync(file, JSON.stringify({ ...saved, general: { newVersions: false } }));
    const store = new SinkStore(ws.config);
    assert.equal(store.getSettings().general.whatsNew, true);
    store.updateSettings({ general: { whatsNew: false } });
    store.updateSettings({ general: { newVersions: true } });
    assert.equal(new SinkStore(ws.config).getSettings().general.whatsNew, false);
  });
});
