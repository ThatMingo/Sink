// Sink's own files that can't be read, can't be saved or hold something odd (reliability audit 2026-12-26, findings
// 1, 3, 4, 5 and 9). The faults are made with plain folders in the way, so they work for every user, also root.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Session } from '@sink/shared';
import { ChangeTracker } from '../src/change-tracker.js';
import { loadConfig } from '../src/config.js';
import { SavedFile } from '../src/data-files.js';
import { WorktreeMetadataStore } from '../src/git-worktrees.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import { InternetGateway } from '../src/internet-gateway.js';
import { ProjectCommandsStore } from '../src/process-runner.js';
import { SinkStore } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

/** While `during` runs, a folder stands where the file was: it can't be read, and nothing can be saved over it. */
function inTheWay<T>(file: string, during: () => T): T {
  const away = `${file}.away`;
  if (fs.existsSync(file)) fs.renameSync(file, away);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  try {
    return during();
  } finally {
    fs.rmSync(file, { recursive: true });
    if (fs.existsSync(away)) fs.renameSync(away, file);
  }
}

const damagedCopies = (dir: string, name: string) =>
  fs.readdirSync(dir).filter((n) => n.startsWith(`${name}.damaged-`));

const worktree = (id: string) => ({
  path: `/w/${id}`,
  projectId: id,
  branch: id,
  baseBranch: 'main',
  createdAt: '2026-12-26T00:00:00.000Z',
});

/** Each list that holds something of several projects, chats or harnesses: how one entry is saved and read. */
const lists: Array<{
  file: string;
  save: (dataDir: string, id: string) => void;
  has: (dataDir: string, id: string) => boolean;
}> = [
  {
    file: 'project-commands.json',
    save: (d, id) => void new ProjectCommandsStore(d, () => {}).setTestCommand(id, 'run'),
    has: (d, id) => new ProjectCommandsStore(d).get(id).testCommand === 'run',
  },
  {
    file: 'worktrees.json',
    save: (d, id) => new WorktreeMetadataStore(d, () => {}).upsert(worktree(id)),
    has: (d, id) => new WorktreeMetadataStore(d).list().some((r) => r.projectId === id),
  },
  {
    file: 'harness-sign-in.json',
    save: (d, id) =>
      new HarnessSignIns(
        d,
        () => {},
        () => {},
        {},
        () => {},
      ).setUse(id === 'first' ? 'claude' : 'codex', true),
    has: (d, id) =>
      fs
        .readFileSync(path.join(d, 'harness-sign-in.json'), 'utf8')
        .includes(id === 'first' ? 'claude' : 'codex'),
  },
];

for (const list of lists) {
  test(`${list.file}: a list that can't be read is never saved over`, (t) => {
    const { dataDir, cleanup } = createTestWorkspace();
    t.after(cleanup);
    list.save(dataDir, 'first');
    inTheWay(path.join(dataDir, list.file), () =>
      assert.throws(() => list.save(dataDir, 'second'), /can't be read right now/),
    );
    assert.ok(list.has(dataDir, 'first'));
    list.save(dataDir, 'second');
    assert.ok(list.has(dataDir, 'first') && list.has(dataDir, 'second'));
  });

  test(`${list.file}: a cut-off list is kept beside the new one`, (t) => {
    const { dataDir, cleanup } = createTestWorkspace();
    t.after(cleanup);
    list.save(dataDir, 'first');
    fs.writeFileSync(path.join(dataDir, list.file), '{"first": {"te');
    list.save(dataDir, 'second');
    assert.ok(list.has(dataDir, 'second'));
    const [copy] = damagedCopies(dataDir, list.file);
    assert.match(fs.readFileSync(path.join(dataDir, copy!), 'utf8'), /first/);
  });
}

test('a program that could not read its list when it started never saves over it later', (t) => {
  const { dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  new ProjectCommandsStore(dataDir).setTestCommand('first', 'run');
  const said: string[] = [];
  const file = path.join(dataDir, 'project-commands.json');
  const store = inTheWay(file, () => {
    const s = new ProjectCommandsStore(dataDir, (m) => said.push(m));
    assert.equal(s.get('first').testCommand, null);
    s.get('first');
    return s;
  });
  assert.equal(said.length, 1, 'said once');
  store.setTestCommand('second', 'run');
  assert.equal(store.get('first').testCommand, 'run');
});

test('the Undo records of a chat are not lost to one failed read', (t) => {
  const { dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const tracker = new ChangeTracker(dataDir) as unknown as {
    save(sessionId: string, record: { turnId: string }): void;
    load(sessionId: string): Array<{ turnId: string }>;
  };
  tracker.save('s', { turnId: 'one' });
  inTheWay(path.join(dataDir, 'changes', 's', 'turns.json'), () =>
    assert.throws(() => tracker.save('s', { turnId: 'two' })),
  );
  tracker.save('s', { turnId: 'three' });
  assert.deepEqual(
    tracker.load('s').map((r) => r.turnId),
    ['one', 'three'],
  );
});

test('the allowed addresses: a damaged list allows nothing, says so and is kept', (t) => {
  const { dataDir, rootDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const make = (content: string) => {
    fs.writeFileSync(path.join(dataDir, 'network.json'), content);
    const said: string[] = [];
    const gateway = new InternetGateway({
      listen: '127.0.0.1',
      port: 0,
      ownAddresses: [],
      hostAddresses: [],
      dataDir,
      runDir: rootDir,
      onLog: (_level, m) => said.push(m),
    });
    assert.deepEqual(gateway.status().allowed, []);
    assert.match(said.join('\n'), /so none is/);
  };
  make('{"allowed": ["10.0');
  assert.equal(damagedCopies(dataDir, 'network.json').length, 1);
  make('{"allowed": ["no address at all"]}');
});

test('a refused change is not saved later', (t) => {
  const { store, config, dataDir, projectsDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const refused = (name: string, change: () => unknown) =>
    inTheWay(path.join(dataDir, name), () => assert.throws(change));

  const idle = store.getSettings().harnesses.idleMinutes;
  refused('settings.json', () => store.updateSettings({ harnesses: { idleMinutes: idle + 1 } }));
  assert.equal(store.getSettings().harnesses.idleMinutes, idle);
  refused('settings.json', () => store.addHarness('Extra', 'extra --acp'));
  assert.deepEqual(store.getSettings().harnesses.added, []);

  store.upsertSession({ id: 's', projectId: 'p', harnessId: 'claude' } as Session);
  const edit = { ...store.getSession('s')!, customLabel: 'New name' };
  refused('sessions.json', () => store.saveSessionEdit(edit));
  assert.equal(store.getSession('s')!.customLabel, undefined);
  const fresh = { id: 'fresh', projectId: 'p', harnessId: 'claude' } as Session;
  refused('sessions.json', () => store.saveSessionEdit(fresh));
  assert.equal(store.getSession('fresh'), null);

  const theme = { name: 'Sea', kind: 'light', colors: {} } as never;
  refused('themes.json', () => store.saveTheme(theme));
  assert.deepEqual(store.listThemes(), []);

  // What is saved next holds none of it.
  store.upsertSession({ id: 's2', projectId: 'p', harnessId: 'claude' } as Session);
  const again = new SinkStore(config);
  assert.equal(again.getSession('s')!.customLabel, undefined);
  assert.equal(again.getSettings().harnesses.idleMinutes, idle);
  assert.ok(projectsDir);
});

test('a project whose saving was refused is not there', async (t) => {
  const { store, dataDir, projectsDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  for (const name of ['one', 'two']) fs.mkdirSync(path.join(projectsDir, name));
  await store.openExistingProject(path.join(projectsDir, 'one'));
  const file = path.join(dataDir, 'projects.json');
  fs.renameSync(file, `${file}.away`);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  await assert.rejects(store.openExistingProject(path.join(projectsDir, 'two')));
  fs.rmSync(file, { recursive: true });
  const projects = store.listProjects();
  assert.deepEqual(
    projects.map((p) => [p.name, p.order]),
    [['one', 0]],
  );
});

test('one odd entry never stops the other projects, chats and drafts from opening', (t) => {
  const { config, dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const write = (name: string, value: unknown) =>
    fs.writeFileSync(path.join(dataDir, name), JSON.stringify(value));
  const session = { id: 's', projectId: 'p', harnessId: 'claude' };
  write('drafts/blank-projects.json', { version: 999, p: { text: 'mine' }, future: true });
  write('sessions.json', [null, { ...session, draft: { text: 'typed' } }, { id: 7 }]);
  write('projects.json', [{ id: 'p', name: 'P', path: '/p', order: 0 }, 'odd']);

  const store = new SinkStore(config);
  assert.deepEqual(Object.keys(store.getBlankDrafts()), ['p']);
  assert.equal(store.getBlankDrafts().p!.text, 'mine');
  assert.deepEqual(
    store.listSessions().map((s) => [s.id, s.draft.text, s.draft.attachments]),
    [['s', 'typed', []]],
  );
  assert.deepEqual(
    store.listProjects().map((p) => p.id),
    ['p'],
  );
  assert.equal(store.getDataWarnings().length, 3);
  assert.equal(damagedCopies(dataDir, 'sessions.json').length, 1);
  assert.equal(damagedCopies(path.join(dataDir, 'drafts'), 'blank-projects.json').length, 1);
  // Said and copied once, not at every start.
  assert.deepEqual(new SinkStore(config).getDataWarnings(), []);
});

test('a file that can neither be read nor copied stops the start, with words that help', (t) => {
  const { config, dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  for (const name of ['settings.json', 'projects.json', 'sessions.json'])
    inTheWay(path.join(dataDir, name), () =>
      assert.throws(
        () => new SinkStore(config),
        (err: Error) =>
          err.message.includes(name) && /Nothing was changed.*KEEP-RUNNING\.md/.test(err.message),
      ),
    );
});

test('a damaged session-secret: the log says what to do, and the file stays', (t) => {
  const { dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const before = { ...process.env };
  t.after(() => {
    process.env = before;
  });
  process.env.SINK_DATA_DIR = dataDir;
  process.env.SINK_USER = 'admin';
  process.env.SINK_PASS = 'test-pass-secret-123';
  delete process.env.SINK_SESSION_SECRET;
  const file = path.join(dataDir, 'session-secret');
  for (const content of ['', 'abcdefabcdefabcdefabcdef']) {
    fs.writeFileSync(file, content);
    assert.throws(() => loadConfig(), /delete only this file.*signs in again/);
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
  fs.rmSync(file);
  inTheWay(file, () =>
    assert.throws(() => loadConfig(), /can't read its own file.*session-secret/),
  );
  assert.ok(loadConfig().sessionSecret.length >= 32);
});

test('SavedFile: a refused save leaves the old content', (t) => {
  const { dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const file = path.join(dataDir, 'x.json');
  const saved = new SavedFile<number[]>(file, () => [], Array.isArray);
  saved.save([1]);
  t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  });
  assert.throws(() => saved.save([2]), /full/);
  assert.deepEqual(saved.read(), [1]);
});

test("the start script gives Sink's own lists back to Sink", (t) => {
  const script = fs.readFileSync(new URL('../../docker/core-start.sh', import.meta.url), 'utf8');
  const line = /^find "\$data"(?:.*\\\n)*.*/m.exec(script)?.[0];
  assert.ok(line, 'the start script looks for them');
  assert.match(line, /-type f/);
  assert.doesNotMatch(line, /-L\b/);
  if (process.getuid?.() !== 0) return t.skip('needs root to change owners');
  const { dataDir, cleanup } = createTestWorkspace();
  t.after(cleanup);
  const file = path.join(dataDir, 'settings.json');
  fs.writeFileSync(file, '{}', { mode: 0o000 });
  const outside = path.join(path.dirname(dataDir), 'outside');
  fs.writeFileSync(outside, '');
  fs.symlinkSync(outside, path.join(dataDir, 'link'));
  const run = line.replaceAll('sink:sink', 'nobody').replace('-user sink', '-user nobody');
  const done = spawnSync('sh', ['-euc', `data=${dataDir}\n${run}`], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  const info = fs.statSync(file);
  assert.ok(info.uid !== 0 && (info.mode & 0o600) === 0o600);
  assert.equal(fs.statSync(outside).uid, 0);
});
