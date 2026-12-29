// Removing a project with its data kept, and opening it again: the chats and the draft are never lost, also when the
// disk is full or Sink stops half way (reliability audit 2026-12-26, finding 10).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Session } from '@sink/shared';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

/** A project with two chats and an unsent message, and the four lists its data moves between. */
async function setup(t: test.TestContext) {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const folder = path.join(fs.realpathSync(ws.config.projectsDir), 'demo');
  fs.mkdirSync(folder, { recursive: true });
  const { project } = await ws.store.openExistingProject(folder);
  for (const id of ['one', 'two'])
    ws.store.upsertSession({ id, projectId: project.id, harnessId: 'codex' } as Session);
  ws.store.saveBlankDraft(project.id, 'not sent yet', []);
  const file = (name: string) => path.join(ws.dataDir, name);
  return {
    ...ws,
    folder,
    project,
    files: {
      projects: file('projects.json'),
      sessions: file('sessions.json'),
      drafts: file('drafts/blank-projects.json'),
      keptSessions: file('archived-sessions.json'),
      keptDrafts: file('drafts/archived-projects.json'),
    },
    /** Sink as it comes up again from what is on the disk now. */
    restart: () => new SinkStore(ws.config),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Saving `file` fails as on a full disk. `then`: every save after it too, as if Sink stopped right there. */
function noRoomFor(t: test.TestContext, file: string, then = false): () => void {
  const real = fs.renameSync;
  let stopped = false;
  const mock = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (String(to) === file || (then && stopped)) {
      stopped = true;
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    }
    real(from, to);
  });
  return () => mock.mock.restore();
}

/** Where the project's data is: in Sink's own lists, or kept. Each chat and the draft exactly once. */
function whereIsIt(store: SinkStore, s: Setup): 'in Sink' | 'kept' {
  const project = store.listProjects().find((p) => p.path === s.folder);
  const chats = store.listSessions().filter((c) => c.id === 'one' || c.id === 'two');
  const kept = store.listKeptProjectData().filter((k) => k.path === s.folder);
  if (project) {
    assert.deepEqual(chats.map((c) => c.id).sort(), ['one', 'two']);
    assert.ok(chats.every((c) => c.projectId === project.id));
    assert.equal(store.getBlankDrafts()[project.id]?.text, 'not sent yet');
    assert.deepEqual(kept, []);
    return 'in Sink';
  }
  assert.deepEqual(chats, []);
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0].sessions.map((c) => c.id).sort(), ['one', 'two']);
  assert.equal(kept[0].draft?.text, 'not sent yet');
  return 'kept';
}

const FILES = ['projects', 'sessions', 'drafts', 'keptSessions', 'keptDrafts'] as const;

test('a removed project keeps its chats and draft, and gets them back', async (t) => {
  const s = await setup(t);
  s.store.removeProject(s.project.id, false);
  assert.equal(whereIsIt(s.store, s), 'kept');
  assert.equal(whereIsIt(s.restart(), s), 'kept');
  await s.store.openExistingProject(s.folder);
  assert.equal(whereIsIt(s.store, s), 'in Sink');
  assert.equal(whereIsIt(s.restart(), s), 'in Sink');
});

for (const name of FILES) {
  test(`removing: no room for ${name}, now or from then on`, async (t) => {
    for (const stops of [false, true]) {
      const s = await setup(t);
      const roomAgain = noRoomFor(t, s.files[name], stops);
      let refused = false;
      try {
        s.store.removeProject(s.project.id, false);
      } catch {
        refused = true;
      }
      // What it said is true: refused means that nothing changed.
      assert.equal(whereIsIt(s.store, s), refused ? 'in Sink' : 'kept');
      roomAgain();
      assert.equal(whereIsIt(s.restart(), s), refused ? 'in Sink' : 'kept');
      s.store.later.tryAll();
      assert.equal(whereIsIt(s.restart(), s), refused ? 'in Sink' : 'kept');
      if (refused) s.store.removeProject(s.project.id, false);
      assert.equal(whereIsIt(s.restart(), s), 'kept');
    }
  });

  test(`opening it again: no room for ${name}, now or from then on`, async (t) => {
    for (const stops of [false, true]) {
      const s = await setup(t);
      s.store.removeProject(s.project.id, false);
      const roomAgain = noRoomFor(t, s.files[name], stops);
      let refused = false;
      await s.store.openExistingProject(s.folder).catch(() => (refused = true));
      assert.equal(whereIsIt(s.store, s), refused ? 'kept' : 'in Sink');
      roomAgain();
      assert.equal(whereIsIt(s.restart(), s), refused ? 'kept' : 'in Sink');
      s.store.later.tryAll();
      if (refused) await s.store.openExistingProject(s.folder);
      assert.equal(whereIsIt(s.restart(), s), 'in Sink');
    }
  });

  test(`removing with its data: no room for ${name}`, async (t) => {
    const s = await setup(t);
    const roomAgain = noRoomFor(t, s.files[name]);
    let refused = false;
    try {
      s.store.removeProject(s.project.id, true);
    } catch {
      refused = true;
    }
    roomAgain();
    // Refused: it is still in the list, so it can be tried again, and then nothing of it is left.
    assert.equal(
      s.store.listProjects().some((p) => p.id === s.project.id),
      refused,
    );
    if (refused) s.store.removeProject(s.project.id, true);
    s.store.later.tryAll();
    for (const store of [s.store, s.restart()]) {
      assert.deepEqual(store.listProjects(), []);
      assert.deepEqual(store.listSessions(), []);
      assert.deepEqual(store.listKeptProjectData(), []);
    }
  });
}

test('tidying up at the start leaves alone what is in one place only', async (t) => {
  const s = await setup(t);
  // A damaged list of projects: the chats belong to no project now, but they are not kept anywhere else either.
  fs.writeFileSync(s.files.projects, '{broken');
  const store = s.restart();
  assert.deepEqual(
    store
      .listSessions()
      .map((c) => c.id)
      .sort(),
    ['one', 'two'],
  );
  assert.equal(store.getBlankDrafts()[s.project.id]?.text, 'not sent yet');
});

test('the folder of all projects is never a project itself (owner, 2026-12-27)', async (t) => {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  fs.mkdirSync(path.join(ws.config.projectsDir, 'demo'), { recursive: true });
  for (const all of ['', '/', fs.realpathSync(ws.config.projectsDir)])
    await assert.rejects(ws.store.openExistingProject(all), /holds all projects/);
  assert.equal(ws.store.listProjects().length, 0);
  assert.equal((await ws.store.openExistingProject('demo')).project.name, 'demo');
});
