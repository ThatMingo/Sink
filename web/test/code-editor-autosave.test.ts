// Auto save in the Code Editor: every file is saved, also when the next one is typed in at once, and a save that fails
// says so and is tried again (CODE-EDITOR.md "Saving"; reliability audit 2026-12-26, finding 16).
import assert from 'node:assert/strict';
import test from 'node:test';
import { api } from '../src/state/api.js';
import { codeEditorStore as store } from '../src/state/code-editor-store.js';

type Write = Parameters<typeof api.writeFsFile>[1];
type Answer = Awaited<ReturnType<typeof api.writeFsFile>>;

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

/** A small disk that behaves as Sink's server does: it refuses a save when the file isn't the one that was read. */
async function setup(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'error', () => {});
  const disk = new Map([
    ['a.txt', { content: 'a', mtimeMs: 1000 }],
    ['b.txt', { content: 'b', mtimeMs: 1000 }],
  ]);
  const writes: string[] = [];
  const state = { problem: '', hold: null as Promise<void> | null };
  t.mock.method(api, 'readFsFile', async (_p: string, path: string) => ({
    ...disk.get(path)!,
    binary: false,
    tooLarge: false,
    sizeBytes: 1,
    maxBytes: 1000,
    encoding: 'UTF-8',
    eol: 'LF',
  }));
  t.mock.method(api, 'writeFsFile', async (_p: string, w: Write) => {
    writes.push(`${w.path}: ${w.content}`);
    if (state.hold) await state.hold;
    if (state.problem) throw new Error(state.problem);
    const file = disk.get(w.path)!;
    if (!w.force && w.expectedMtimeMs !== file.mtimeMs) return { conflict: true } as Answer;
    disk.set(w.path, { content: w.content, mtimeMs: file.mtimeMs + 100 });
    return { mtimeMs: file.mtimeMs + 100 } as Answer;
  });
  store.setAutoSave(true);
  await store.openFile('p', 'a.txt');
  await store.openFile('p', 'b.txt');
  t.after(() => {
    store.clearAll();
    store.setAutoSave(false);
  });
  const tab = (path: string) => store.getWorkspace('p').tabs.find((x) => x.path === path)!;
  return {
    disk,
    writes,
    state,
    tab,
    type: (path: string, text: string) => store.updateTabContent('p', tab(path).id, text),
    wait: async (ms: number) => {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('typing in a second file does not take the first one out of Auto save', async (t) => {
  const s = await setup(t);
  s.type('a.txt', 'a changed');
  await s.wait(600);
  s.type('b.txt', 'b changed');
  await s.wait(1200);
  assert.equal(s.disk.get('a.txt')!.content, 'a changed');
  assert.equal(s.disk.get('b.txt')!.content, 'b changed');
});

test('a failed Auto save says why, tries again, and stops saying it once it is saved', async (t) => {
  const s = await setup(t);
  s.state.problem = 'the disk is full';
  s.type('a.txt', 'a changed');
  await s.wait(1200);
  assert.equal(s.tab('a.txt').saveError, 'the disk is full');
  await s.wait(5000);
  assert.equal(s.writes.length, 2);
  s.state.problem = '';
  await s.wait(5000);
  assert.equal(s.disk.get('a.txt')!.content, 'a changed');
  assert.equal(s.tab('a.txt').saveError, undefined);
  await s.wait(20_000);
  assert.equal(s.writes.length, 3);
});

test('trying again never writes over a file that changed on disk meanwhile', async (t) => {
  const s = await setup(t);
  s.state.problem = 'the disk is full';
  s.type('a.txt', 'mine');
  await s.wait(1200);
  s.disk.set('a.txt', { content: 'theirs', mtimeMs: 9000 });
  s.state.problem = '';
  await s.wait(5000);
  assert.equal(s.disk.get('a.txt')!.content, 'theirs');
  assert.equal(s.tab('a.txt').diskState, 'changed_dirty');
  assert.equal(s.tab('a.txt').content, 'mine');
  await s.wait(20_000);
  assert.equal(s.writes.length, 2);
});

test('typing on while a save is under way is no conflict with itself', async (t) => {
  const s = await setup(t);
  let go = () => {};
  s.state.hold = new Promise((r) => (go = r));
  s.type('a.txt', 'one');
  await s.wait(1200);
  s.type('a.txt', 'one two');
  await s.wait(1200);
  s.state.hold = null;
  go();
  await settle();
  assert.equal(s.disk.get('a.txt')!.content, 'one two');
  assert.equal(s.tab('a.txt').diskState, 'clean');
});

test('a file closed with Discard, and Auto save turned Off, save nothing', async (t) => {
  const s = await setup(t);
  s.type('a.txt', 'thrown away');
  store.closeTabForce('p', s.tab('a.txt').id);
  s.type('b.txt', 'only here');
  store.setAutoSave(false);
  await s.wait(20_000);
  assert.deepEqual(s.writes, []);
  store.setAutoSave(true);
  await s.wait(1200);
  assert.equal(s.disk.get('b.txt')!.content, 'only here');
});
