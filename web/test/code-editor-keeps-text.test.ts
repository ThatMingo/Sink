// The Code Editor never loses typed text, nor what somebody else wrote to the same file (CODE-EDITOR.md "Saving" and
// "Files changed outside the Code Editor"; the audit of 2026-12-27, fault 1).
import assert from 'node:assert/strict';
import test from 'node:test';
import { api, ApiError } from '../src/state/api.js';
import { codeEditorStore as store } from '../src/state/code-editor-store.js';
import { SharedWatch } from '../src/state/shared-watch.js';
import { filesMovedTopic, openFileChangedTopic } from '../src/state/workspace-events.js';

type Write = Parameters<typeof api.writeFsFile>[1];
type Answer = Awaited<ReturnType<typeof api.writeFsFile>>;
type Read = Awaited<ReturnType<typeof api.readFsFile>>;

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

/** A small disk that behaves as Sink's server does. `hold` keeps the answers of reads back until it is resolved. */
async function setup(t: test.TestContext, ...paths: string[]) {
  t.mock.method(console, 'error', () => {});
  let clock = 1000;
  const disk = new Map(paths.map((p) => [p, { content: p, mtimeMs: clock }]));
  const state = { hold: null as Promise<void> | null };
  t.mock.method(api, 'readFsFile', async (_p: string, path: string) => {
    const file = disk.get(path);
    const now = file && { ...file };
    if (state.hold) await state.hold;
    if (!now) throw new ApiError(404, 'Not found');
    return { ...now, binary: false, tooLarge: false, encoding: 'UTF-8', eol: 'LF' } as Read;
  });
  t.mock.method(api, 'writeFsFile', async (_p: string, w: Write) => {
    const file = disk.get(w.path);
    if (!w.force && typeof w.expectedMtimeMs === 'number' && file?.mtimeMs !== w.expectedMtimeMs)
      return { ok: false, conflict: true, mtimeMs: file?.mtimeMs ?? 0 } as Answer;
    disk.set(w.path, { content: w.content, mtimeMs: (clock += 100) });
    return { ok: true, mtimeMs: clock } as Answer;
  });
  for (const p of paths) await store.openFile('p', p);
  t.after(() => store.clearAll());
  const tab = (path: string) => store.getWorkspace('p').tabs.find((x) => x.path === path)!;
  return {
    disk,
    state,
    tab,
    type: (path: string, text: string) => store.updateTabContent('p', tab(path).id, text),
    save: (path: string) => store.saveTab('p', tab(path).id),
    /** Somebody else writes the file; `told`: Sink's news about it arrives. */
    outside: async (path: string, content: string | null, told = true) => {
      if (content === null) disk.delete(path);
      else disk.set(path, { content, mtimeMs: (clock += 100) });
      if (told)
        openFileChangedTopic.emit({
          projectId: 'p',
          path,
          exists: content !== null,
          mtimeMs: content === null ? undefined : clock,
        });
      await settle();
    },
  };
}

test('Save never saves over what somebody else wrote: the person chooses first', async (t) => {
  const s = await setup(t, 'a');
  for (const told of [true, false]) {
    s.type('a', `mine ${told}`);
    await s.outside('a', `theirs ${told}`, told);
    assert.equal((await s.save('a')).conflict, true);
    assert.equal(await store.saveAllInProject('p'), false);
    assert.equal(s.disk.get('a')!.content, `theirs ${told}`);
    assert.equal(s.tab('a').diskState, 'changed_dirty');
    assert.match(store.changedOnDisk('p')!, /a\. Open each one/);
    // Their version, and then a later one: "Keep my changes" is only about the one that was shown.
    store.keepLocalChanges('p', s.tab('a').id);
    await s.outside('a', 'later', false);
    assert.equal((await s.save('a')).conflict, true);
    assert.equal(s.disk.get('a')!.content, 'later');
    store.keepLocalChanges('p', s.tab('a').id);
    assert.equal((await s.save('a')).ok, true);
    assert.equal(s.disk.get('a')!.content, `mine ${told}`);
  }
});

test('a deleted file is made anew only by Save, also when nobody said that it is gone', async (t) => {
  const s = await setup(t, 'a');
  s.type('a', 'mine');
  await s.outside('a', null, false);
  assert.equal((await s.save('a')).ok, false);
  assert.equal(s.tab('a').diskState, 'deleted');
  assert.equal(s.disk.has('a'), false);
  assert.equal((await s.save('a')).ok, true);
  assert.equal(s.disk.get('a')!.content, 'mine');
});

test('text typed while the file is read again stays', async (t) => {
  const s = await setup(t, 'a');
  let go = () => {};
  s.state.hold = new Promise((r) => (go = r));
  await s.outside('a', 'theirs');
  s.type('a', 'typed meanwhile');
  go();
  await settle();
  assert.equal(s.tab('a').content, 'typed meanwhile');
  assert.equal(s.tab('a').diskState, 'changed_dirty');
  assert.equal((await s.save('a')).conflict, true);
  assert.equal(s.disk.get('a')!.content, 'theirs');
});

test('of two looks at a file the newer one counts, and a save meanwhile is newer than both', async (t) => {
  const s = await setup(t, 'a');
  let first = () => {};
  s.state.hold = new Promise((r) => (first = r));
  await s.outside('a', 'one');
  s.state.hold = null;
  await s.outside('a', 'two');
  first();
  await settle();
  assert.equal(s.tab('a').content, 'two');

  let late = () => {};
  s.state.hold = new Promise((r) => (late = r));
  const look = store.reloadTabFromDisk('p', s.tab('a').id);
  s.state.hold = null;
  s.type('a', 'saved meanwhile');
  assert.equal((await s.save('a')).ok, true);
  late();
  await look;
  await settle();
  assert.equal(s.tab('a').content, 'saved meanwhile');
});

test('what changed while nobody watched is found: changed, deleted, and with unsaved text', async (t) => {
  const s = await setup(t, 'a', 'b', 'c', 'd');
  s.type('c', 'mine');
  await s.outside('a', 'new', false);
  await s.outside('b', null, false);
  await s.outside('c', 'theirs', false);
  await store.lookAtDisk('p');
  await settle();
  assert.equal(s.tab('a').content, 'new');
  assert.equal(s.tab('b').diskState, 'deleted');
  assert.deepEqual([s.tab('c').content, s.tab('c').diskState], ['mine', 'changed_dirty']);
  assert.equal(s.tab('d').diskState, 'clean');
});

test('a renamed file stays the one on the screen, in the split and in Back and Forward', async (t) => {
  await setup(t, 'dir/a', 'b', 'c');
  const ws = store.getWorkspace('p');
  const [a, b] = ws.tabs;
  store.setSplit('p', 'right', a.id);
  store.setActiveTab('p', b.id);
  filesMovedTopic.emit({
    projectId: 'p',
    moves: [
      { from: 'dir', to: 'other' },
      { from: 'b', to: 'b2' },
    ],
  });
  assert.deepEqual([a.path, b.path], ['other/a', 'b2']);
  assert.equal(ws.activeTabId, b.id);
  assert.equal(ws.splitTabId, a.id);
  const open = ws.tabs.length;
  for (let i = 0; i < 3; i++) store.goHistory('p', -1);
  assert.equal(ws.activeTabId, a.id);
  assert.equal(ws.tabs.length, open);
});

test('the wishes of several Panels stand next to each other', () => {
  const told: string[][] = [];
  const watch = new SharedWatch<string>((all) => told.push(all));
  const editor = watch.add('a');
  const preview = watch.add('b');
  editor();
  editor();
  const again = watch.add('b');
  preview();
  again();
  assert.deepEqual(told, [['a'], ['a', 'b'], ['b'], ['b', 'b'], ['b'], []]);
});
