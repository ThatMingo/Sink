import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PackageQuestion, Session, SystemPackage } from '@sink/shared';
import { startInstallDoor } from '../src/install-door.js';
import { PackageRequests } from '../src/package-requests.js';
import { SettingRequests } from '../src/setting-requests.js';
import type { SessionManager } from '../src/session-manager.js';
import { SystemPackages } from '../src/system-packages.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

// M5 part 3 (docs/WORK/M5-PLAN.md): a program in the agents' box asks for a package, and the owner answers.

const command = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docker/sink-install',
);

describe('sink-install asks the owner', () => {
  let ws: TestWorkspace;
  let sm: SessionManager;
  let packages: SystemPackages;
  let requests: PackageRequests;
  let door: Awaited<ReturnType<typeof startInstallDoor>>;
  let session: Session;
  let now: number;
  let waitMs: number;
  let said: PackageQuestion[][];
  /** What the box says of the packages it was given. */
  let box: (name: string) => Omit<SystemPackage, 'name'>;

  const listed = () =>
    (
      JSON.parse(fs.readFileSync(path.join(ws.rootDir, 'box', 'packages.json'), 'utf8')) as {
        packages: string[];
      }
    ).packages;
  const start = () => {
    requests = new PackageRequests({
      sm,
      packages,
      onQuestions: (questions) => said.push(questions),
      waitMs,
      now: () => now + performance.now(),
    });
    sm.packageRequests = requests;
  };
  const ask = (name: unknown, mark?: string) =>
    requests.ask(name, mark, new AbortController().signal);
  const cards = () => [...sm.pendingApprovals.values()].map((p) => p.request);
  const answer = (optionId: string) =>
    assert.equal(sm.resolveApproval(cards()[0].id, { optionId }, 'admin').ok, true);

  beforeEach(async () => {
    ws = createTestWorkspace();
    sm = createTestSessionManager(ws);
    now = 1_000_000;
    waitMs = 5_000;
    said = [];
    box = () => ({ state: 'installed' });
    const configDir = path.join(ws.rootDir, 'box');
    fs.mkdirSync(configDir);
    packages = new SystemPackages({
      dataDir: ws.dataDir,
      configDir,
      ask: async () => {
        const { revision, packages: names } = JSON.parse(
          fs.readFileSync(path.join(configDir, 'packages.json'), 'utf8'),
        );
        const report = names.map((name: string) => ({ name, ...box(name) }));
        return { report: { revision, packages: report }, byHand: [] };
      },
      onLog: () => {},
    });
    start();
    door = await startInstallDoor(
      {
        packages: requests,
        settings: new SettingRequests({ sm, marks: requests.marks, onChange() {} }),
      },
      (message) => assert.fail(message),
      0,
    );
    const project = await ws.store.createNewProject('films');
    const at = new Date().toISOString();
    session = ws.store.upsertSession({
      id: crypto.randomUUID(),
      projectId: project.id,
      harnessId: 'claude',
      title: 'Films',
      approvalMode: 'auto',
      createdAt: at,
      updatedAt: at,
      lastActivityAt: at,
      signs: { working: false, needsAttention: false, failed: false, newMessages: false },
    } as unknown as Session);
  });
  afterEach(() => {
    door.close();
    ws.cleanup();
  });

  it('in the chat it was run in: the name, and nothing else from the box', async () => {
    const waits = ask('FFmpeg', requests.mark(session.id));
    const [card] = cards();
    assert.equal(card.sessionId, session.id);
    assert.equal(card.systemPackage, 'ffmpeg');
    assert.equal(card.title, 'Install a program: ffmpeg');
    assert.deepEqual(
      card.options.map((o) => [o.label, o.role]),
      [
        ['Allow', 'approve'],
        ['Deny', 'deny'],
      ],
    );
    assert.equal(ws.store.getSession(session.id)?.signs.approvalCount, 1);
    assert.deepEqual(said, [], 'only there');
    assert.deepEqual(listed(), [], 'nothing before the answer');
    answer('allow');
    assert.deepEqual(await waits, {
      code: 0,
      text: 'ffmpeg is installed, and stays after updates of Sink.',
    });
    assert.deepEqual(listed(), ['ffmpeg']);
    assert.equal(ws.store.getSession(session.id)?.signs.approvalCount, 0);
    // The next time there is nothing to ask.
    assert.equal((await ask('ffmpeg')).code, 0);
    assert.deepEqual(cards(), []);
  });

  it('Deny installs nothing, and the same name is not asked again for ten minutes', async () => {
    const mark = requests.mark(session.id);
    const waits = ask('ffmpeg', mark);
    answer('deny');
    const no = await waits;
    assert.equal(no.code, 1);
    assert.match(no.text, /said no to ffmpeg/);
    assert.deepEqual(listed(), []);
    assert.deepEqual(await ask('ffmpeg'), no);
    assert.deepEqual([cards(), said], [[], []]);
    now += 10 * 60_000;
    void ask('ffmpeg', mark);
    assert.equal(cards().length, 1);
    answer('deny');
    // The owner's own list is always the owner's.
    packages.add('ffmpeg');
    assert.equal((await ask('ffmpeg')).code, 0);
  });

  it('without an answer the command ends, the question stays, and Allow works later', async () => {
    waitMs = 50;
    start();
    const mark = requests.mark(session.id);
    const first = await ask('ffmpeg', mark);
    assert.equal(first.code, 75);
    assert.match(first.text, /stays open.*sink-install ffmpeg/);
    // The reply that asked ended: that takes away only what belongs to that reply.
    sm.cancelApprovalsForTurn(session.id, 'some-turn');
    assert.equal((await ask('ffmpeg', mark)).code, 75);
    assert.equal(cards().length, 1, 'the same question');
    box = () => ({ state: 'installing' });
    answer('allow');
    await waitFor(() => listed().includes('ffmpeg'), 'the list, with nobody waiting');
    const still = await ask('ffmpeg', mark);
    assert.deepEqual([still.code, /being installed/.test(still.text)], [75, true]);
    box = () => ({ state: 'installed' });
    assert.equal((await ask('ffmpeg', mark)).code, 0);
  });

  it('asked twice, also from another place, it is one question with one answer', async () => {
    const both = [ask('ffmpeg', requests.mark(session.id)), ask('ffmpeg')];
    assert.equal(cards().length, 1);
    assert.deepEqual(said, []);
    answer('allow');
    assert.deepEqual(
      (await Promise.all(both)).map((a) => a.code),
      [0, 0],
    );
  });

  it('outside a chat, or with a mark nobody gave, it is a question of its own', async () => {
    const waits = ask('ffmpeg', 'made-up');
    assert.deepEqual(cards(), []);
    const [question] = requests.questions();
    assert.equal(question.name, 'ffmpeg');
    assert.deepEqual(said, [[question]]);
    assert.equal(requests.answer(question.id, true), true);
    assert.equal(requests.answer(question.id, false), false, 'the first answer counts');
    assert.equal((await waits).code, 0);
    assert.deepEqual(said.at(-1), []);
    const no = ask('gimp');
    requests.answer(requests.questions()[0].id, false);
    assert.equal((await no).code, 1);
    assert.deepEqual(listed(), ['ffmpeg']);
  });

  it('a question of a chat is answered in that chat only', async () => {
    void ask('ffmpeg', requests.mark(session.id));
    assert.deepEqual(requests.questions(), []);
    assert.equal(requests.answer(cards()[0].id, true), false);
  });

  it('put on the list in Settings meanwhile, the question is answered', async () => {
    const waits = [ask('ffmpeg', requests.mark(session.id)), ask('gimp')];
    packages.add('ffmpeg');
    packages.add('gimp');
    assert.deepEqual([cards(), requests.questions()], [[], []]);
    assert.deepEqual(
      (await Promise.all(waits)).map((a) => a.code),
      [0, 0],
    );
  });

  it('goes with its chat, without counting as a no', async () => {
    const mark = requests.mark(session.id);
    const waits = ask('ffmpeg', mark);
    sm.cancelApprovalsForTurn(session.id);
    assert.match((await waits).text, /closed without an answer/);
    void ask('ffmpeg', mark);
    assert.equal(cards().length, 1);
  });

  it('follows a program that goes on with another chat', () => {
    const mark = requests.mark('gone');
    assert.equal(requests.mark(session.id, mark), mark);
    void ask('ffmpeg', mark);
    assert.equal(cards()[0].sessionId, session.id);
  });

  it('says why an allowed one could not be installed', async () => {
    box = () => ({ state: 'failed', message: 'Debian has no package with exactly this name.' });
    const waits = ask('nosuch', requests.mark(session.id));
    answer('allow');
    const failed = await waits;
    assert.equal(failed.code, 1);
    assert.match(failed.text, /could not be installed: Debian has no package/);
  });

  it('refuses what is no name, and more than ten questions at once', async () => {
    for (const name of ['--purge', 'two names', 'a;b', '', 7, null, 'x'.repeat(200)])
      assert.equal((await ask(name)).code, 1, String(name));
    assert.deepEqual(said, []);
    for (let i = 0; i < 10; i++) void ask(`tool-${i}`);
    assert.match((await ask('tool-10')).text, /10 questions wait/);
    assert.equal(requests.questions().length, 10);
  });

  const run = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: unknown; out: string }>((resolve) =>
      execFile(
        command,
        args,
        { env: { ...process.env, SINK_INSTALL_DOOR: `127.0.0.1:${door.port}`, ...env } },
        (err, out, more) => resolve({ code: err ? err.code : 0, out: `${out}${more}` }),
      ),
    );

  it('the command itself: asks with its chat’s mark, waits, prints the answer', async () => {
    const waits = run(['Bash'], { SINK_CHAT: requests.mark(session.id) });
    await waitFor(() => cards().length === 1, 'the card');
    assert.equal(cards()[0].systemPackage, 'bash');
    answer('allow');
    const done = await waits;
    assert.equal(done.code, 0);
    assert.match(done.out, /Asking the owner for bash[^]*bash is installed/);

    const second = run(['tar']);
    await waitFor(() => requests.questions().length === 1, 'the question');
    requests.answer(requests.questions()[0].id, false);
    assert.deepEqual([(await second).code, listed()], [1, ['bash']]);
  });

  it('the command without a name, for help, and without Sink', async () => {
    assert.equal((await run([])).code, 2);
    assert.equal((await run(['--help'])).code, 0);
    const alone = await run(['bash'], { SINK_INSTALL_DOOR: '127.0.0.1:1' });
    assert.equal(alone.code, 1);
    assert.match(alone.out, /Sink can't be reached/);
  });

  it('its address takes nothing but such a question', async () => {
    const at = (page: string, init?: RequestInit) =>
      fetch(`http://127.0.0.1:${door.port}${page}`, { method: 'POST', body: '{}', ...init });
    const status = async (...args: Parameters<typeof at>) => (await at(...args)).status;
    assert.equal(await status('/agents/mcp'), 404);
    assert.equal(await status('/api/system-packages'), 404);
    assert.equal(await status('/install', { headers: { origin: 'http://localhost:3000' } }), 403);
    assert.equal(await status('/install', { method: 'GET', body: undefined }), 405);
    assert.equal(await status('/install', { body: 'x' }), 400);
    assert.equal(await status('/install', { body: 'null' }), 200);
    assert.equal(await status('/install', { body: 'x'.repeat(5000) }), 413);
    assert.deepEqual([cards(), said], [[], []]);
  });
});
