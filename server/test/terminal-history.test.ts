import assert from 'node:assert/strict';
import os from 'node:os';
import { it } from 'node:test';
import { SIZE_MARK, SizeMarkReader, TerminalHistory } from '../src/terminal-history.js';
import { TerminalManager } from '../src/terminal.js';

const MARK = `${SIZE_MARK}120;30\x07`;

it('takes a size mark out of the output, wherever the output is cut', () => {
  const whole = `a\x1b[31mb${MARK}c\x1b[0m`;
  for (let cut = 0; cut <= whole.length; cut += 1) {
    const reader = new SizeMarkReader();
    const parts = [...reader.read(whole.slice(0, cut)), ...reader.read(whole.slice(cut))];
    const at = parts.findIndex((p) => typeof p !== 'string');
    assert.deepEqual(parts[at], { cols: 120, rows: 30 }, `cut at ${cut}`);
    assert.equal(parts.slice(0, at).join(''), 'a\x1b[31mb', `cut at ${cut}`);
    assert.equal(parts.slice(at + 1).join(''), 'c\x1b[0m', `cut at ${cut}`);
  }
});

it('holds back nothing of what a program writes', () => {
  const reader = new SizeMarkReader();
  assert.deepEqual(reader.read('x\x1b[2'), ['x\x1b[2']);
  assert.deepEqual(reader.read('x\x1b]'), ['x']);
  assert.deepEqual(reader.read('0;title\x07y'), ['\x1b]0;title\x07y']);
});

it('keeps each part with its size, and only the last lines', () => {
  const history = new TerminalHistory(80, 24);
  history.append('1\n2\n', 100);
  history.resize(80, 24);
  history.resize(90, 24);
  history.resize(100, 24);
  history.append('3\n4\n', 100);
  assert.deepEqual(history.replay(), [
    { cols: 80, rows: 24, data: '1\n2\n' },
    { cols: 100, rows: 24, data: '3\n4\n' },
  ]);
  history.append('5\n', 4);
  assert.equal(history.text(), '3\n4\n5\n');
  assert.equal(history.replay().length, 1);
});

it('a shell says each new size at its place in the output, and tells it again to who comes later', async () => {
  const seen: string[] = [];
  const mgr = new TerminalManager({
    getIdleMinutes: () => 0,
    getOutputLimitLines: () => 5000,
    onShellsUpdated: () => undefined,
    onOutput: (_id, data) => seen.push(data),
    onResized: (_id, cols, rows) => seen.push(`<${cols}x${rows}>`),
    onExited: () => undefined,
  });
  const until = async (what: string) => {
    for (let i = 0; i < 200 && !seen.join('').includes(what); i += 1)
      await new Promise((r) => setTimeout(r, 25));
    assert.ok(seen.join('').includes(what), `${what} in ${JSON.stringify(seen)}`);
  };
  try {
    const { id } = await mgr.createShell({
      projectId: null,
      cwd: os.tmpdir(),
      cols: 90,
      rows: 24,
      shellBinary: '/bin/sh',
    });
    mgr.attachClient('me', id);
    mgr.writeInput(id, 'echo is-$((40+1)); stty size\n');
    await until('24 90');
    mgr.resize(id, 100, 3);
    await until('<100x3>');
    mgr.writeInput(id, 'echo is-$((40+2)); stty size\n');
    await until('3 100');
    const all = seen.join('');
    assert.ok(all.indexOf('is-41') < all.indexOf('<100x3>'));
    assert.ok(all.indexOf('<100x3>') < all.indexOf('is-42'));
    assert.ok(!all.includes('sink-size'));
    const steps = mgr.attachClient('later', id)!;
    assert.match(steps.find((s) => s.cols === 90)!.data, /is-41/);
    assert.match(steps.at(-1)!.data, /is-42/);
    assert.deepEqual([steps.at(-1)!.cols, steps.at(-1)!.rows], [100, 3]);
  } finally {
    mgr.closeAllShells();
    mgr.dispose();
  }
});
