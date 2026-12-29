import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { watchForRestart } from '../src/restart.js';

// M5 part 2 (docs/WORK/M5-PLAN.md): the helper ends the workspace service when Core asks. That Docker then starts the
// box again is tried in the real two boxes (.github/ci/two-boxes.mjs).

describe('Restart Workspace: the helper', () => {
  let dir: string;
  let file: string;
  let stop: (() => void) | null = null;
  let service: ChildProcess | null = null;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-restart-'));
    file = path.join(dir, 'restart.json');
  });
  afterEach(() => {
    stop?.();
    stop = null;
    service?.kill('SIGKILL');
    service = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const ask = (id: string) => fs.writeFileSync(file, JSON.stringify({ id }));
  const start = async (onTerm: string) => {
    service = spawn(process.execPath, [
      '-e',
      `process.on('SIGTERM', () => { ${onTerm} }); setInterval(() => {}, 1000); console.log('up')`,
    ]);
    await new Promise((resolve) => service!.stdout!.once('data', resolve));
    const { pid } = service;
    stop = watchForRestart({ file, service: pid!, politeMs: 300, lookMs: 20, onLog: () => {} });
    return pid!;
  };
  const ended = () =>
    new Promise<string>((resolve) =>
      service!.once('exit', (code, signal) => resolve(signal ?? String(code))),
    );
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 600));

  it('ends it politely', async () => {
    await start('process.exit(7)');
    const end = ended();
    ask('one');
    assert.equal(await end, '7');
  });

  it('ends one that ignores it, and one that is frozen, by force', async () => {
    for (const frozen of [false, true]) {
      fs.rmSync(file, { force: true });
      const pid = await start('');
      if (frozen) process.kill(pid, 'SIGSTOP');
      const end = ended();
      ask('one');
      assert.equal(await end, 'SIGKILL');
      stop?.();
    }
  });

  it('never restarts for a request that was there already, or for a file it can’t read', async () => {
    ask('one');
    await start('process.exit(7)');
    await quiet();
    ask('one');
    fs.writeFileSync(file, '{"id":');
    await quiet();
    fs.writeFileSync(file, '{"id":5}');
    await quiet();
    assert.equal(service!.exitCode, null);
    const end = ended();
    ask('two');
    assert.equal(await end, '7');
  });
});
