import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  addCodexModelList,
  addSinkFile,
  deleteOldModelLists,
  sinkPlace,
} from '../src/agents/sink-place.js';
import { setWorkspaceHost, workspaceHost } from '../src/workspace/host.js';

/**
 * Sink deletes its own old lists of Codex's models (owner, 2026-12-30), the one exception to "Sink only adds files".
 * What must stay: anything changed, not Sink's, younger than a day, in use, or just given to a Codex.
 */
const DAY = 24 * 60 * 60_000;
let root: string;
const savedConfig = process.env.SINK_HARNESS_CONFIG_DIR;
const dataDir = () => path.join(root, 'data');
const generated = () => path.join(root, 'harness-config', 'sink-generated');
const nameOf = (text: string) =>
  `codex-models-${crypto.createHash('sha256').update(text).digest('hex')}.json`;

/** A list as an earlier Sink run left it (this Sink never gave it to anyone), `ageMs` old. */
async function left(text: string, ageMs = 2 * DAY, name = nameOf(text)): Promise<string> {
  const file = path.join(await sinkPlace(dataDir(), generated()), name);
  fs.writeFileSync(file, text);
  const when = (Date.now() - ageMs) / 1000;
  fs.utimesSync(file, when, when);
  return file;
}
const tidy = (now?: () => number) => deleteOldModelLists(dataDir(), generated(), now);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-model-lists-'));
  fs.mkdirSync(path.join(root, 'harness-config'));
});
afterEach(() => {
  if (savedConfig === undefined) delete process.env.SINK_HARNESS_CONFIG_DIR;
  else process.env.SINK_HARNESS_CONFIG_DIR = savedConfig;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("Sink's own old lists of Codex's models", () => {
  it('go when they are older than a day and nothing uses them; every other file stays', async () => {
    const old = await left('old');
    const stay = [
      await left('young', DAY / 2),
      // Not exactly what Sink made: changed since, an older Sink's name, a name that isn't its content's.
      await left('changed by someone', 2 * DAY, nameOf('as Sink made it')),
      await left('older Sink', 2 * DAY, 'model-catalog-0123456789abcdef.json'),
      await left('mine', 2 * DAY, 'codex-models-mine.json'),
      await addSinkFile(dataDir(), generated(), 'pi-providers', '.json', '{}'),
      path.join(path.dirname(old), 'MADE-BY-SINK.txt'),
    ];
    const link = path.join(path.dirname(old), nameOf('a link'));
    const target = path.join(root, 'personal.json');
    fs.writeFileSync(target, 'a link');
    fs.utimesSync(target, 1, 1);
    fs.symlinkSync(target, link);
    const before = stay.map((file) => fs.readFileSync(file, 'utf8'));

    assert.deepEqual(await tidy(), [path.basename(old)]);
    assert.ok(!fs.existsSync(old));
    assert.deepEqual(
      stay.map((file) => fs.readFileSync(file, 'utf8')),
      before,
    );
    assert.ok(fs.lstatSync(link).isSymbolicLink() && fs.existsSync(target));
    assert.equal(
      fs.readdirSync(path.dirname(old)).filter((n) => n.startsWith('.')).length,
      0,
      'no hidden work files left',
    );
  });

  it('a list a running program was started with stays until that program has ended', async () => {
    const used = await left('used');
    const codex = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)', '--', `model_catalog_json="${used}"`],
      { stdio: 'ignore' },
    );
    await once(codex, 'spawn');
    try {
      assert.deepEqual(await tidy(), []);
      assert.ok(fs.existsSync(used));
    } finally {
      codex.kill();
      await once(codex, 'exit');
    }
    assert.deepEqual(await tidy(), [path.basename(used)]);
  });

  it('a list just given to a Codex stays, however old the file is; needed again after it went, it is added again', async () => {
    const file = await left('again');
    assert.equal(await addCodexModelList(dataDir(), generated(), 'again'), file);
    assert.deepEqual(await tidy(), [], 'that Codex may not have read it yet');
    assert.deepEqual(await tidy(() => Date.now() + 2 * DAY), [path.basename(file)]);
    assert.equal(await addCodexModelList(dataDir(), generated(), 'again'), file);
    assert.equal(fs.readFileSync(file, 'utf8'), 'again');
  });

  it('nothing goes when Sink cannot ask which programs run', async () => {
    const file = await left('unsure');
    const host = await workspaceHost();
    const client = new Proxy(host.client, {
      get(target, key) {
        if (key === 'processes') return () => Promise.reject(new Error('no list'));
        const value = Reflect.get(target, key) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    setWorkspaceHost(
      new Proxy(host, { get: (t, k) => (k === 'client' ? client : Reflect.get(t, k)) }),
    );
    try {
      await assert.rejects(tidy(), /no list/);
    } finally {
      setWorkspaceHost(host);
    }
    assert.ok(fs.existsSync(file));
  });

  it('a new list is what sets it off, and the same list again does not', async () => {
    const old = await left('old');
    const now = await addCodexModelList(dataDir(), generated(), 'new');
    for (let i = 0; i < 200 && fs.existsSync(old); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(!fs.existsSync(old));
    assert.ok(fs.existsSync(now));
    const later = await left('old');
    await addCodexModelList(dataDir(), generated(), 'new');
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(fs.existsSync(later));
  });

  it("a folder made by a Sink that never deleted (its note says so) is still Sink's own", async () => {
    const place = await sinkPlace(dataDir(), generated());
    const note = path.join(place, 'MADE-BY-SINK.txt');
    const word = /mark: ([0-9a-f]{32})/.exec(fs.readFileSync(note, 'utf8'))![1]!;
    fs.chmodSync(note, 0o640);
    fs.writeFileSync(
      note,
      'Sink made this folder and adds the files it generates for this harness here.\n' +
        'Sink never changes or removes a file here; old ones can be deleted when no program of this harness runs.\n' +
        `Sink's mark: ${word}\n`,
    );
    assert.equal(await sinkPlace(dataDir(), generated()), place);
  });
});
