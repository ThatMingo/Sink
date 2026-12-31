import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { readHarnessConfigFile } from '../src/agents/config-files.js';
import { addSinkFile, sinkPlace } from '../src/agents/sink-place.js';

/**
 * Sink adds the files it generates for a harness to its own place in that harness's settings folder, and never writes
 * over or deletes anything there (GPT's second and third M3 re-checks; the owner's rules of 2026-12-20: Sink checks
 * that its folder is still its own before adding, and never knowingly adds to someone else's folder).
 */
let root: string;
const savedConfig = process.env.SINK_HARNESS_CONFIG_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-agent-side-'));
  fs.mkdirSync(path.join(root, 'harness-config'));
});

afterEach(() => {
  if (savedConfig === undefined) delete process.env.SINK_HARNESS_CONFIG_DIR;
  else process.env.SINK_HARNESS_CONFIG_DIR = savedConfig;
  fs.rmSync(root, { recursive: true, force: true });
});

const place = () => ({ within: path.join(root, 'harness-config') });
const dataDir = () => path.join(root, 'data');
const harness = (name: string) => path.join(root, 'harness-config', name);
const catalog = (text: string) =>
  addSinkFile(dataDir(), harness('codex'), 'model-catalog', '.json', text);
/** Every file under `dir` with its text (what must stay byte for byte). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) {
      const full = path.join(entry.parentPath, entry.name);
      out[path.relative(dir, full)] = fs.readFileSync(full, 'utf8');
    }
  return out;
}

describe("Files Sink adds for the harnesses (only ever added, in Sink's own checked place)", () => {
  it("are named after their content, readable by the agents' group, and shared by programs with the same content", async () => {
    fs.mkdirSync(harness('pi'));
    const file = await addSinkFile(dataDir(), harness('pi'), 'providers', '.json', '{"a":1}\n');
    assert.match(path.basename(file), /^providers-[0-9a-f]{16}\.json$/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o660);
    assert.equal(await readHarnessConfigFile(file, place()), '{"a":1}\n');
    assert.equal(
      await addSinkFile(dataDir(), harness('pi'), 'providers', '.json', '{"a":1}\n'),
      file,
    );
    // Many programs starting at once with the same settings: one file; other settings: another file.
    const many = await Promise.all(
      Array.from({ length: 32 }, () =>
        addSinkFile(dataDir(), harness('pi'), 'providers', '.json', '{"b":2}\n'),
      ),
    );
    assert.equal(new Set(many).size, 1);
    assert.notEqual(many[0], file);
    assert.equal(path.dirname(many[0]!), path.dirname(file));
  });

  it("GPT's third re-check, critical 1: an edit to a file Sink made is never written over", async () => {
    fs.mkdirSync(harness('codex'));
    const first = await catalog('{"models":[]}\n');
    fs.writeFileSync(first, 'my own notes');
    const second = await catalog('{"models":[]}\n');
    assert.notEqual(second, first, 'the edited file is left alone; the content goes to a new name');
    assert.equal(fs.readFileSync(first, 'utf8'), 'my own notes');
    assert.equal(fs.readFileSync(second, 'utf8'), '{"models":[]}\n');
    // Something else at the content's name (a link, a folder) is left alone too.
    const third = await catalog('{"models":[1]}\n');
    fs.rmSync(third);
    fs.mkdirSync(third);
    const fourth = await catalog('{"models":[1]}\n');
    assert.notEqual(fourth, third);
    assert.ok(fs.statSync(third).isDirectory());
  });

  it('a model list far bigger than 4 MB is one file, however often Codex starts (the disk that filled up, 2026-12-30)', async () => {
    fs.mkdirSync(harness('codex'));
    // About what hundreds of models make, each with Codex's own instructions.
    const big = (mark: string) => `${mark}${'é'.repeat(6 * 1024 * 1024)}\n`;
    const first = await catalog(big('a'));
    for (let start = 0; start < 5; start++) assert.equal(await catalog(big('a')), first);
    assert.deepEqual(new Set(await Promise.all([1, 2, 3].map(() => catalog(big('a'))))).size, 1);
    // The same size with other content is another file.
    const other = await catalog(big('b'));
    assert.notEqual(other, first);
    assert.equal(fs.readFileSync(other, 'utf8'), big('b'));
    assert.equal(fs.readdirSync(path.dirname(first)).length, 3, "two lists and Sink's note");
  });

  it('a changed file at the wanted name costs one more file, not one more at each start', async () => {
    fs.mkdirSync(harness('codex'));
    const first = await catalog('{"models":[]}\n');
    // Same size, so only its content tells.
    fs.writeFileSync(first, '{"MODELS":[]}\n');
    const second = await catalog('{"models":[]}\n');
    assert.notEqual(second, first);
    for (let start = 0; start < 5; start++) assert.equal(await catalog('{"models":[]}\n'), second);
    assert.equal(fs.readFileSync(first, 'utf8'), '{"MODELS":[]}\n', 'left alone');
    assert.equal(fs.readdirSync(path.dirname(first)).length, 3);
  });

  it("GPT's third re-check, critical 1: Sink's folder swapped for a link while Sink runs: a fresh place, the linked folder untouched", async () => {
    fs.mkdirSync(harness('codex'));
    const made = path.dirname(await catalog('{"v":1}\n'));
    const personal = harness('personal');
    fs.mkdirSync(personal);
    fs.writeFileSync(path.join(personal, 'model_catalog.json'), 'personal text');
    const before = snapshot(personal);
    fs.renameSync(made, `${made}-aside`);
    fs.symlinkSync(personal, made);
    const next = await catalog('{"v":1}\n');
    assert.notEqual(path.dirname(next), made);
    assert.deepEqual(
      snapshot(personal),
      before,
      'nothing added to or changed in the linked folder',
    );
    assert.ok(fs.lstatSync(made).isSymbolicLink());
  });

  it('a plain folder put at the name of Sink’s place, or at a name in a hand-edited record, is not taken over', async () => {
    fs.mkdirSync(harness('dsh'));
    const made = path.dirname(
      await addSinkFile(dataDir(), harness('dsh'), 'overlay', '.yaml', 'a: 1\n'),
    );
    // Moved aside and a look-alike folder (even with a copy of the note but not Sink's word) put in its place.
    fs.renameSync(made, `${made}-aside`);
    fs.mkdirSync(made);
    fs.writeFileSync(path.join(made, 'MADE-BY-SINK.txt'), 'Sink made this folder\n');
    fs.writeFileSync(path.join(made, 'mine.yaml'), 'mine');
    const before = snapshot(made);
    const next = path.dirname(
      await addSinkFile(dataDir(), harness('dsh'), 'overlay', '.yaml', 'a: 1\n'),
    );
    assert.notEqual(next, made);
    assert.deepEqual(snapshot(made), before);
    // A record pointing at an existing folder of someone else's (GPT's case: edited by hand).
    const theirs = path.join(harness('dsh'), 'sink-0123456789abcdef');
    fs.mkdirSync(theirs);
    fs.writeFileSync(path.join(theirs, 'model_catalog.json'), 'theirs');
    const record = path.join(dataDir(), 'harness-places.json');
    const doc = JSON.parse(fs.readFileSync(record, 'utf8')) as Record<string, { name: string }>;
    doc[harness('dsh')]!.name = 'sink-0123456789abcdef';
    fs.writeFileSync(record, JSON.stringify(doc));
    const third = path.dirname(
      await addSinkFile(dataDir(), harness('dsh'), 'overlay', '.yaml', 'a: 1\n'),
    );
    assert.notEqual(third, theirs);
    assert.deepEqual(snapshot(theirs), { 'model_catalog.json': 'theirs' });
  });

  it('the place is found again after a restart; a lost, broken or older record makes a fresh one', async () => {
    fs.mkdirSync(harness('pi'));
    const made = await sinkPlace(dataDir(), harness('pi'));
    assert.match(path.basename(made), /^sink-[0-9a-f]{16}$/);
    assert.deepEqual(fs.readdirSync(made), ['MADE-BY-SINK.txt']);
    assert.equal(await sinkPlace(dataDir(), harness('pi')), made, 'the same place again');
    const record = path.join(dataDir(), 'harness-places.json');
    for (const broken of ['{', '[]', JSON.stringify({ [harness('pi')]: path.basename(made) })]) {
      fs.writeFileSync(record, broken);
      const fresh = await sinkPlace(dataDir(), harness('pi'));
      assert.notEqual(fresh, made, broken);
      assert.ok(fs.existsSync(made), 'the old place is left as it is');
    }
  });

  it('are refused when a link an agent made leads out of the harness settings folder', async () => {
    const sinkData = path.join(root, 'sink');
    fs.mkdirSync(sinkData);
    fs.symlinkSync(sinkData, harness('pi'));
    await assert.rejects(
      () => addSinkFile(dataDir(), harness('pi'), 'providers', '.json', 'x'),
      /outside/,
    );
    assert.deepEqual(fs.readdirSync(sinkData), [], 'nothing written into Sink’s folder');
    // Sink's place itself linked out of the settings folder: a fresh place, nothing written there.
    fs.mkdirSync(harness('codex'));
    const made = path.dirname(await catalog('x'));
    fs.rmSync(made, { recursive: true });
    fs.symlinkSync(sinkData, made);
    const next = await catalog('x');
    assert.notEqual(path.dirname(next), made);
    assert.deepEqual(fs.readdirSync(sinkData), []);
  });

  it('are checked on a Mac and in tests too, not only in the Docker image', async () => {
    delete process.env.SINK_HARNESS_CONFIG_DIR;
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.symlinkSync(path.join(root, 'elsewhere'), harness('pi'));
    await assert.rejects(() => sinkPlace(dataDir(), harness('pi')), /outside/);
    assert.deepEqual(fs.readdirSync(path.join(root, 'elsewhere')), []);
  });
});
