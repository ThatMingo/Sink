import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Session, SettingAsks } from '@sink/shared';
import { startInstallDoor } from '../src/install-door.js';
import type { PackageRequests } from '../src/package-requests.js';
import { ChatMarks } from '../src/owner-questions.js';
import { ASKABLE_SETTINGS, SettingRequests } from '../src/setting-requests.js';
import type { SessionManager } from '../src/session-manager.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

// SETTINGS.md "Agents asking for a change": an agent asks to change how Sink looks, and the owner answers.

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const command = path.join(root, 'docker/sink-settings');
const themeText = (change: Record<string, unknown> = {}, colors: Record<string, string> = {}) => {
  const theme = JSON.parse(fs.readFileSync(path.join(root, 'docs/help/theme-dark.json'), 'utf8'));
  return JSON.stringify({
    ...theme,
    name: 'Harbor',
    ...change,
    colors: { ...theme.colors, ...colors },
  });
};

describe('sink-settings asks the owner', () => {
  let ws: TestWorkspace;
  let sm: SessionManager;
  let requests: SettingRequests;
  let marks: ChatMarks;
  let session: Session;
  let said: SettingAsks[];
  let now: number;
  let doors: Awaited<ReturnType<typeof startInstallDoor>>[];

  const start = (more: { waitMs?: number; undoMs?: number } = {}) => {
    marks = new ChatMarks();
    requests = new SettingRequests({
      sm,
      marks,
      onChange: (asks) => said.push(asks),
      waitMs: 5_000,
      now: () => now + performance.now(),
      ...more,
    });
  };
  const ask = (name?: unknown, value?: unknown, more: Record<string, unknown> = {}) =>
    requests.ask(
      { name, value, chat: marks.mark(session.id), ...more },
      new AbortController().signal,
    );
  const cards = () => [...sm.pendingApprovals.values()].map((p) => p.request);
  const answer = (optionId: string) =>
    assert.equal(sm.resolveApproval(cards()[0].id, { optionId }, 'admin').ok, true);
  const look = () => ws.store.getSettings().appearance;
  const loaded = () => ws.store.listThemes().map((t) => t.name);

  beforeEach(async () => {
    ws = createTestWorkspace();
    sm = createTestSessionManager(ws);
    said = [];
    doors = [];
    now = 1_000_000;
    start();
    const project = await ws.store.createNewProject('films');
    const at = new Date().toISOString();
    session = ws.store.upsertSession({
      id: crypto.randomUUID(),
      projectId: project.id,
      harnessId: 'codex',
      title: 'Films',
      // Goes on alone: Sink still asks.
      approvalMode: 'auto',
      createdAt: at,
      updatedAt: at,
      lastActivityAt: at,
      signs: { working: false, needsAttention: false, failed: false, newMessages: false },
    } as unknown as Session);
  });
  afterEach(() => {
    for (const door of doors) door.close();
    ws.cleanup();
  });

  it('shows the old and the new value in the chat, and changes nothing before Allow', async () => {
    const waits = ask('chat-text-size', '18px');
    const [card] = cards();
    assert.equal(card.sessionId, session.id);
    assert.equal(card.title, 'Change Sink: Text size in the Chat');
    assert.deepEqual([card.settingChange?.from, card.settingChange?.to], ['14 px', '18 px']);
    // No "always": each change is asked about.
    assert.deepEqual(
      card.options.map((o) => o.label),
      ['Allow', 'Deny'],
    );
    assert.equal(ws.store.getSettings().chat.textSize, 14);
    answer('allow');
    const done = await waits;
    assert.equal(done.code, 0);
    assert.match(done.text, /18 px \(before: 14 px\)/);
    assert.equal(ws.store.getSettings().chat.textSize, 18);
    assert.equal((await ask('chat-text-size', '18')).code, 0, 'it is so already');
    assert.deepEqual(cards(), []);
  });

  it('can change each thing on its list, and Undo takes each back', async () => {
    const wanted: Record<string, string> = {
      appearance: 'dark',
      corners: 'square',
      'light-theme': 'paper',
      'dark-theme': 'harbor',
    };
    ws.store.saveTheme({ ...JSON.parse(themeText()) });
    ws.store.saveTheme({ ...JSON.parse(themeText({ name: 'Paper', kind: 'light' })) });
    const before = structuredClone(ws.store.getSettings());
    for (const { name, now: value } of ASKABLE_SETTINGS) {
      const waits = ask(name, wanted[name] ?? '20');
      answer('allow');
      assert.equal((await waits).code, 0, name);
      assert.equal(
        value(ws.store.getSettings()).toLowerCase(),
        wanted[name] ?? '20',
        'only what was asked for',
      );
      const { undo } = requests.asks();
      assert.equal(requests.undo(undo!.id, true), true);
      assert.deepEqual(ws.store.getSettings(), before, name);
      assert.equal(requests.asks().undo, null);
    }
  });

  it('takes nothing else, and no value Sink does not know', async () => {
    for (const name of [
      'providers',
      'notifications',
      'harnesses.asking',
      'permissionModes',
      'network',
      '__proto__',
      'constructor',
      7,
      {},
    ]) {
      const no = await ask(name, 'x');
      assert.equal(no.code, 1, String(name));
      assert.match(no.text, /only the owner changes, in Settings/);
    }
    for (const [name, value] of [
      ['chat-text-size', '8'],
      ['chat-text-size', '33'],
      ['chat-text-size', '1e1'],
      ['chat-text-size', undefined],
      ['appearance', 'blue'],
      ['dark-theme', 'Nowhere'],
      ['corners', { theme: 'dark' }],
    ])
      assert.match((await ask(name, value)).text, /can be:/, `${String(name)} ${String(value)}`);
    assert.deepEqual([cards(), said], [[], []]);
  });

  it('Deny holds for that value for ten minutes; another value may be asked for', async () => {
    const waits = ask('chat-text-size', '30');
    answer('deny');
    const no = await waits;
    assert.equal(no.code, 1);
    assert.match(no.text, /said no.*Settings → Chat/);
    assert.deepEqual(await ask('chat-text-size', '30'), no);
    assert.deepEqual(cards(), []);
    void ask('chat-text-size', '16');
    assert.equal(cards().length, 1);
    answer('deny');
    now += 10 * 60_000;
    void ask('chat-text-size', '30');
    assert.equal(cards().length, 1);
  });

  it('asked twice it is one question; another value takes its place', async () => {
    const first = [ask('chat-text-size', '16'), ask('chat-text-size', '16')];
    assert.equal(cards().length, 1);
    const second = ask('chat-text-size', '20');
    assert.deepEqual(
      cards().map((c) => c.settingChange?.to),
      ['20 px'],
    );
    for (const old of await Promise.all(first)) assert.match(old.text, /closed without an answer/);
    answer('allow');
    assert.equal((await second).code, 0);
    assert.equal(ws.store.getSettings().chat.textSize, 20);
  });

  it('without an answer the command ends, the question stays, and Allow works later', async () => {
    start({ waitMs: 30 });
    const first = await ask('appearance', 'dark');
    assert.equal(first.code, 75);
    assert.match(first.text, /stays open.*sink-settings appearance dark/);
    // The reply that asked ended.
    sm.cancelApprovalsForTurn(session.id, 'some-turn');
    answer('allow');
    await waitFor(() => look().theme === 'dark', 'the change, with nobody waiting');
    assert.equal((await ask('appearance', 'dark')).code, 0);
  });

  it('loads a theme and uses it; Undo takes both back', async () => {
    const waits = ask('load-theme', 'harbor.json', { theme: themeText() });
    const [{ settingChange }] = cards();
    assert.deepEqual(
      [settingChange?.setting, settingChange?.from, settingChange?.to, settingChange?.warning],
      ['Dark theme', 'Default', 'Harbor', undefined],
    );
    assert.match(settingChange!.notes!.join(' '), /while the device is set to dark/);
    assert.deepEqual(loaded(), []);
    answer('allow');
    assert.equal((await waits).code, 0);
    assert.deepEqual(
      [loaded(), look().darkTheme, look().lightTheme],
      [['Harbor'], 'Harbor', 'Default'],
    );
    assert.equal((await ask('load-theme', 'x', { theme: themeText() })).code, 0, 'already so');

    // A new version under the same name, and back to the first one.
    const again = ask('load-theme', 'harbor.json', { theme: themeText({}, { accent: '#123456' }) });
    assert.match(cards()[0].settingChange!.notes!.join(' '), /new one replaces it/);
    answer('allow');
    await again;
    assert.equal(ws.store.listThemes()[0].colors.accent, '#123456');
    requests.undo(requests.asks().undo!.id, true);
    assert.notEqual(ws.store.listThemes()[0].colors.accent, '#123456');
    assert.equal(look().darkTheme, 'Harbor');
  });

  it('Undo of a new theme leaves nothing behind', async () => {
    const waits = ask('load-theme', 'harbor.json', { theme: themeText() });
    answer('allow');
    await waits;
    requests.undo(requests.asks().undo!.id, true);
    assert.deepEqual([loaded(), look().darkTheme], [[], 'Default']);
  });

  it('says when a theme would not show, and when it is hard to read', async () => {
    ws.store.updateSettings({ appearance: { theme: 'light' } });
    start({ undoMs: 20 });
    const waits = ask('load-theme', 'x.json', {
      theme: themeText({}, { 'text-1': '#222222', 'text-2': '#222222' }),
    });
    const change = cards()[0].settingChange!;
    assert.match(change.notes!.join(' '), /Appearance is Light now/);
    assert.match(change.warning!, /Low contrast/);
    answer('allow');
    assert.match((await waits).text, /Appearance is Light now.*Low contrast/);
    // Whoever can't read the screen needs Undo longer than a moment.
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.ok(requests.asks().undo);
  });

  it('refuses what is no theme, with the reason', async () => {
    for (const [theme, why] of [
      ['hello', /not JSON/],
      ['{"name":"A","kind":"dark","colors":{}}', /misses \d+ color roles/],
      [themeText({ name: 'Default' }), /can't be named Default/],
      [themeText({ name: 'Har\u202ebor' }), /can not be seen/],
      [themeText({}, { accent: 'url(http://evil.example)' }), /can't read the value of accent/],
      ['x'.repeat(256 * 1024 + 1), /at most 256 KB/],
    ] as const)
      assert.match((await ask('load-theme', 'x.json', { theme })).text, why);
    assert.deepEqual(cards(), []);
  });

  it('finds a theme attached to this chat by its name, and none of another chat', async () => {
    const attach = (id: string, text: string, sessionId: string) => {
      const meta = ws.store.saveAttachmentFile({
        kind: 'file',
        originalName: 'Harbor theme.json',
        mimeType: 'application/json',
        buffer: Buffer.from(text),
      });
      ws.store.saveSessionTurns(sessionId, [
        ...ws.store.getSessionTurns(sessionId),
        {
          id,
          sessionId,
          userMessage: { text: 'apply', attachments: [meta] },
          workItems: [],
          status: 'completed',
        } as never,
      ]);
    };
    const other = ws.store.upsertSession({ ...session, id: crypto.randomUUID() });
    attach('a', themeText({ name: 'Theirs' }), other.id);
    assert.match(
      (await ask('load-theme', 'Harbor theme.json')).text,
      /none of that name is attached to this chat/,
    );
    attach('b', themeText({ name: 'Old' }), session.id);
    attach('c', themeText(), session.id);
    void ask('load-theme', './harbor theme.json');
    assert.equal(cards()[0].settingChange?.to, 'Harbor', 'the newest one');
    // Without a chat there is nothing attached.
    const no = await ask('load-theme', 'Harbor theme.json', { chat: 'made-up' });
    assert.equal(no.code, 1);
  });

  it('outside a chat it is a question of its own, which can be put away', async () => {
    const first = ask('corners', 'soft', { chat: undefined });
    assert.deepEqual(cards(), []);
    const [question] = requests.asks().questions;
    assert.deepEqual(said.at(-1)?.questions, [question]);
    assert.equal(requests.answer(question.id, null), true);
    assert.match((await first).text, /closed without an answer/);
    // That was no Deny.
    const second = ask('corners', 'soft', { chat: undefined });
    assert.equal(requests.answer(requests.asks().questions[0].id, true), true);
    assert.equal((await second).code, 0);
    assert.equal(look().corners, 'soft');
    assert.deepEqual(requests.asks().questions, []);
  });

  it('a question of a chat is answered in that chat only', () => {
    void ask('corners', 'soft');
    assert.deepEqual(requests.asks().questions, []);
    assert.equal(requests.answer(cards()[0].id, true), false);
  });

  it('offers Undo for a while, and not once the owner changed it by hand', async () => {
    start({ undoMs: 30 });
    const allow = async (size: string) => {
      const waits = ask('chat-text-size', size);
      answer('allow');
      await waits;
      return requests.asks().undo!.id;
    };
    const first = await allow('16');
    await waitFor(() => requests.asks().undo === null, 'the offer to end');
    assert.equal(requests.undo(first, true), false);
    start();
    const second = await allow('18');
    ws.store.updateSettings({ chat: { textSize: 12 } });
    requests.settingsChanged();
    assert.equal(said.at(-1)?.undo, null);
    assert.equal(requests.undo(second, true), false);
    assert.equal(ws.store.getSettings().chat.textSize, 12);
  });

  it('a theme removed while the question was open is not chosen', async () => {
    ws.store.saveTheme(JSON.parse(themeText()));
    const waits = ask('dark-theme', 'Harbor');
    ws.store.removeTheme('Harbor');
    answer('allow');
    assert.match((await waits).text, /didn't work: Harbor isn't there any more/);
    assert.equal(look().darkTheme, 'Default');
  });

  it('the command itself: lists, reads a theme file, asks with its chat’s mark', async () => {
    const door = await startInstallDoor(
      { packages: {} as PackageRequests, settings: requests },
      (message) => assert.fail(message),
      0,
    );
    doors.push(door);
    const run = (args: string[], at = `127.0.0.1:${door.port}`) =>
      new Promise<{ code: unknown; out: string }>((resolve) =>
        execFile(
          command,
          args,
          {
            cwd: ws.rootDir,
            env: { ...process.env, SINK_INSTALL_DOOR: at, SINK_CHAT: marks.mark(session.id) },
          },
          (err, out, more) => resolve({ code: err ? err.code : 0, out: `${out}${more}` }),
        ),
      );
    const list = await run([]);
    assert.equal(list.code, 0);
    for (const { name } of ASKABLE_SETTINGS) assert.ok(list.out.includes(`${name}: `), name);

    fs.writeFileSync(path.join(ws.rootDir, 'my theme.json'), `\ufeff${themeText()}`);
    const waits = run(['load-theme', 'my', 'theme.json']);
    await waitFor(() => cards().length === 1, 'the card');
    answer('allow');
    const done = await waits;
    assert.equal(done.code, 0, done.out);
    assert.equal(look().darkTheme, 'Harbor');

    assert.equal((await run(['load-theme'])).code, 2);
    assert.equal((await run(['--help'])).code, 0);
    assert.match((await run(['load-theme', 'none.json'])).out, /none of that name is attached/);
    assert.match((await run(['load-theme', '.'])).out, /no theme file Sink can read/);
    fs.writeFileSync(path.join(ws.rootDir, 'big.json'), 'x'.repeat(256 * 1024 + 1));
    assert.match((await run(['load-theme', 'big.json'])).out, /at most 256 KB/);
    assert.match((await run(['corners', 'soft'], '127.0.0.1:1')).out, /Sink can't be reached/);
    const web = await fetch(`http://127.0.0.1:${door.port}/settings`, {
      method: 'POST',
      body: '{}',
      headers: { origin: 'http://localhost:3000' },
    });
    assert.equal(web.status, 403);
  });
});
