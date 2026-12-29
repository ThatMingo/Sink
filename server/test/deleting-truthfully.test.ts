// Deleting only what nothing uses, and never saying "deleted" of something that stayed (reliability audit 2026-12-26,
// findings 2, 8 and 11). A folder stands where a file should be, so it fails for every user, also root.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import type { Attachment, Session, Turn } from '@sink/shared';
import { WorktreeMetadataStore } from '../src/git-worktrees.js';
import { createSinkServer } from '../src/app.js';
import { SinkStore } from '../src/store.js';
import { buildStorageReport, deleteStorageItem } from '../src/storage.js';
import { createTestSessionManager, createTestWorkspace } from './test-helpers.js';

function setup(t: { after(fn: () => void): void }) {
  const ws = createTestWorkspace();
  t.after(ws.cleanup);
  const { store } = ws;
  return {
    ...ws,
    chat: (id: string, patch: Partial<Session> = {}) =>
      store.upsertSession({ id, projectId: 'p', harnessId: 'codex', ...patch } as Session),
    file: (name: string) => {
      const a = store.savePastedTextAttachment({ name, textContent: `text of ${name}` });
      const old = new Date(Date.now() - 8 * 24 * 3600_000);
      fs.utimesSync(a.storagePath!, old, old);
      return a;
    },
    turn: (sessionId: string, attachments: Attachment[]) =>
      store.saveSessionTurns(sessionId, [
        {
          id: 't',
          sessionId,
          userMessage: { text: 'x', attachments },
          workItems: [],
        } as never as Turn,
      ]),
    deps: {
      config: ws.config,
      store,
      sessionManager: createTestSessionManager(ws),
      worktreeStore: new WorktreeMetadataStore(ws.dataDir),
    },
  };
}

function replaceByFolder(file: string): () => void {
  fs.renameSync(file, `${file}.away`);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  return () => {
    fs.rmSync(file, { recursive: true });
    fs.renameSync(`${file}.away`, file);
  };
}

/** Makes deleting this one path fail, as on a disk that is read-only now. */
function cannotDelete(t: test.TestContext, target: string): () => void {
  const real = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (p: fs.PathLike, o?: fs.RmOptions) => {
    if (String(p) === target) throw Object.assign(new Error('refused'), { code: 'EROFS' });
    return real(p, o);
  });
  return () => mock.mock.restore();
}

test('no attachment is deleted while a chat can’t be read', async (t) => {
  const { store, chat, file, turn, deps } = setup(t);
  const [used, unused] = [file('used'), file('unused')];
  chat('s');
  chat('other');
  turn('s', [used]);
  turn('other', [used]);
  assert.deepEqual(store.unusedAttachments(), { ids: [unused.id], problem: null });

  const back = replaceByFolder(store.sessionCopyPath('s'));
  assert.deepEqual(store.unusedAttachments().ids, []);
  const item = (await buildStorageReport(deps)).items.find((i) => i.id === 'other:attachments')!;
  assert.match(item.deleteBlockedReason!, /can't read s\.json.*still in use/);
  await assert.rejects(deleteStorageItem(deps, 'other:attachments'));
  assert.throws(() => store.deleteUnusedAttachments(), /nothing was deleted/);
  // The same check guards files shared with a chat that is deleted.
  store.deleteSession('other');
  back();
  for (const a of [used, unused]) assert.ok(fs.existsSync(a.storagePath!));

  await deleteStorageItem(deps, 'other:attachments');
  assert.ok(fs.existsSync(used.storagePath!));
  assert.ok(!fs.existsSync(unused.storagePath!));
});

test('what a damaged chat or a damaged list still names stays', (t) => {
  const { store, config, dataDir, chat, file, turn } = setup(t);
  const [inChat, inDraft, inQueue] = [file('chat'), file('draft'), file('queue')];
  chat('s', {
    draft: { text: '', attachments: [inDraft], updatedAt: '' },
    queuedMessages: [{ id: 'q', sessionId: 's', text: '', attachments: [inQueue] } as never],
  });
  turn('s', [inChat]);
  for (const f of [store.sessionCopyPath('s'), path.join(dataDir, 'sessions.json')])
    fs.writeFileSync(f, `${fs.readFileSync(f, 'utf8').trimEnd().slice(0, -2)}{{`);
  const again = new SinkStore(config);
  assert.equal(again.listSessions().length, 0, 'the list was damaged, and a copy kept');
  again.deleteUnusedAttachments();
  for (const a of [inChat, inDraft, inQueue]) assert.ok(fs.existsSync(a.storagePath!), a.name);
});

test('a file attached only now is not offered: it can wait in a draft on a phone', (t) => {
  const { store } = setup(t);
  store.savePastedTextAttachment({ textContent: 'new' });
  assert.deepEqual(store.unusedAttachments().ids, []);
});

test('Storage says so when a session copy stays, and deletes the others', async (t) => {
  const { store, deps, chat, turn, projectsDir } = setup(t);
  fs.mkdirSync(path.join(projectsDir, 'one'));
  const { project } = await store.openExistingProject(path.join(projectsDir, 'one'));
  for (const id of ['a', 'b', 'c']) {
    chat(id, { projectId: project.id, externalSessionId: id === 'c' ? null : `ext-${id}` });
    turn(id, []);
    fs.mkdirSync(store.branchRecordsDir(id), { recursive: true });
    fs.writeFileSync(path.join(store.branchRecordsDir(id), 'turns.json'), '[]');
  }
  const undo = cannotDelete(t, store.branchRecordsDir('b'));
  const records = await deleteStorageItem(deps, `branch-records:${project.id}`);
  assert.match(records.problem!, /^1 of 3 sessions could not be deleted\. .*EROFS/);
  assert.deepEqual(
    ['a', 'b', 'c'].map((id) => fs.existsSync(store.branchRecordsDir(id))),
    [false, true, false],
  );
  undo();
  const undo2 = cannotDelete(t, store.sessionCopyPath('a'));
  const copies = await deleteStorageItem(deps, `session-copies:${project.id}`);
  undo2();
  assert.match(copies.problem!, /^1 of 3/);
  assert.deepEqual(copies.removedSessionIds, ['c']);
  assert.ok(
    fs.existsSync(store.sessionCopyPath('a')) && !fs.existsSync(store.sessionCopyPath('b')),
  );
});

test('a chat or project whose files can’t be deleted stays in the list', async (t) => {
  const { store, config, chat, turn, projectsDir } = setup(t);
  fs.mkdirSync(path.join(projectsDir, 'one'));
  const { project } = await store.openExistingProject(path.join(projectsDir, 'one'));
  chat('s', { projectId: project.id });
  turn('s', []);
  const undo = cannotDelete(t, store.sessionCopyPath('s'));
  assert.throws(() => store.deleteSession('s'), /could not delete the files of this chat/);
  assert.throws(() => store.removeProject(project.id, true), /could not delete/);
  undo();
  const again = new SinkStore(config);
  assert.equal(again.listSessions(project.id).length, 1);
  assert.equal(again.getSessionTurns('s').length, 1);
  store.removeProject(project.id, true);
  assert.equal(new SinkStore(config).listProjects().length, 0);
  assert.ok(!fs.existsSync(store.sessionCopyPath('s')));
});

test('a damaged attachment is an error that names it, never a short file or the end of Sink', async (t) => {
  const { store, deps, file, config, litellm } = setup(t);
  const a = file('notes.txt');
  const sink = createSinkServer({ config, store, litellm, connectors: {} });
  await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
  t.after(() => sink.close());
  const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
  });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const get = (id = a.id) => fetch(`${base}/api/attachments/${id}`, { headers: { cookie } });
  const whole = await get();
  assert.equal(whole.status, 200);
  assert.equal(await whole.text(), 'text of notes.txt');
  for (const length of [3, 0]) {
    fs.truncateSync(a.storagePath!, length);
    const res = await get();
    assert.equal(res.status, 500);
    assert.match(await res.text(), new RegExp(`notes.txt.*damaged.*${length} of 17 bytes`));
    assert.throws(() => deps.sessionManager.hydrateAttachments([a]), /damaged/);
  }
  const back = replaceByFolder(a.storagePath!);
  assert.equal((await get()).status, 500);
  back();
  assert.equal((await get('none')).status, 404);
});
