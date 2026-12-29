import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { TerminalManager } from '../src/terminal.js';

// Output arrives in pieces cut at any byte, so a character of several bytes can be cut in two. It has to be shown whole.

/** 100,000 times "─" (3 bytes each), what tables, progress bars and agents' own screens draw, on the given output. */
const draw = (output: 'stdout' | 'stderr') =>
  `node -e "process.${output}.write('\\u2500'.repeat(100000)+'\\nEND\\n')"`;
/** Ends in the middle of a character: what there is of it still shows, as the one mark for a broken character. */
const CUT_SHORT = `printf 'END\\342\\224'`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-whole-'));
const wait = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(ok(), 'the output never came');
};
const broken = (text: string) => [...text].filter((c) => c === '\uFFFD').length;
const lines = (text: string) => [...text].filter((c) => c === '\u2500').length;

for (const output of ['stdout', 'stderr'] as const) {
  it(`Run and Test show every character whole (${output})`, async () => {
    const shown = { run: '', test: '' };
    const mgr = new ProcessRunnerManager({
      dataDir: dir,
      onRunUpdated: () => undefined,
      onRunOutput: (_id, text) => (shown.run += text),
      onTestUpdated: () => undefined,
      onTestOutput: (_project, _id, text) => (shown.test += text),
    });
    await mgr.startRun({ projectId: 'p', cwd: dir, command: draw(output) });
    await mgr.startTest({ projectId: 'p', cwd: dir, command: draw(output) });
    for (const which of ['run', 'test'] as const) {
      await wait(() => shown[which].includes('END'));
      assert.equal(broken(shown[which]), 0, which);
      assert.equal(lines(shown[which]), 100_000, which);
    }
  });
}

it('what a program wrote of a character before it ended still shows', async () => {
  let shown = '';
  const mgr = new ProcessRunnerManager({
    dataDir: dir,
    onRunUpdated: () => undefined,
    onRunOutput: (_id, text) => (shown += text),
    onTestUpdated: () => undefined,
    onTestOutput: () => undefined,
  });
  await mgr.startRun({ projectId: 'p', cwd: dir, command: CUT_SHORT });
  await wait(() => shown === 'END\uFFFD');
});

it('the Terminal shows every character whole', async () => {
  let shown = '';
  const mgr = new TerminalManager({
    getIdleMinutes: () => 0,
    getOutputLimitLines: () => 5000,
    onShellsUpdated: () => undefined,
    onOutput: (_id, data) => (shown += data),
    onExited: () => undefined,
  });
  try {
    const shell = await mgr.createShell({ projectId: null, cwd: dir, shellBinary: '/bin/sh' });
    mgr.attachClient('me', shell.id);
    mgr.writeInput(shell.id, `${draw('stdout')}\n`);
    await wait(() => shown.includes('\nEND'));
    assert.equal(broken(shown), 0);
  } finally {
    mgr.closeAllShells();
    mgr.dispose();
  }
});
