import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { installCrashGuard } from '../src/crash-guard.js';

// Audit 2026-12-07, finding 11: an error nobody caught must not silently end Sink.
describe('crash guard', () => {
  const setup = () => {
    const proc = new EventEmitter();
    const recorded: Array<[string, string]> = [];
    const shutdowns: Array<[string, number]> = [];
    const remove = installCrashGuard(proc, {
      record: (source, message) => recorded.push([source, message]),
      shutdown: (reason, code) => shutdowns.push([reason, code]),
    });
    return { proc, recorded, shutdowns, remove };
  };

  it('records a forgotten promise error in Diagnostics and keeps Sink running', () => {
    const { proc, recorded, shutdowns } = setup();
    proc.emit('unhandledRejection', new Error('disk full'), Promise.resolve());
    proc.emit('unhandledRejection', 'plain text reason', Promise.resolve());
    proc.emit('unhandledRejection', { code: 42 }, Promise.resolve());
    assert.equal(shutdowns.length, 0);
    assert.equal(recorded.length, 3);
    assert.equal(recorded[0]![0], 'process');
    assert.match(recorded[0]![1], /keeps running.*disk full/s);
    assert.match(recorded[1]![1], /plain text reason/);
    assert.match(recorded[2]![1], /"code":42/);
  });

  it('stops agents cleanly and ends with a failure code after a real crash, once', () => {
    const { proc, recorded, shutdowns } = setup();
    proc.emit('uncaughtException', new TypeError('boom'));
    proc.emit('uncaughtException', new TypeError('again while stopping'));
    assert.deepEqual(shutdowns, [['an unexpected error', 1]]);
    assert.equal(recorded.length, 2);
    assert.match(recorded[0]![1], /stopped after an unexpected error.*boom/s);
  });

  it('can be taken off again', () => {
    const { proc, remove } = setup();
    remove();
    assert.equal(proc.listenerCount('unhandledRejection'), 0);
    assert.equal(proc.listenerCount('uncaughtException'), 0);
  });
});
