import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  errorText,
  reportError,
  reportTo,
  setErrorReporter,
  type ErrorToast,
} from '../src/lib/report-error.js';

// Audit 2026-12-07, finding 19: a failure shows as an error toast instead of silence.
describe('reportError', () => {
  const quietConsole = () => {
    const original = console.error;
    console.error = () => {};
    return () => {
      console.error = original;
    };
  };

  it('shows what was being done and why it failed', () => {
    const restore = quietConsole();
    const shown: ErrorToast[] = [];
    const off = setErrorReporter((t) => shown.push(t));
    try {
      reportError('Could not stop the agent', new Error('Session not found'), 1_000);
      reportTo('Could not answer the request')('network down');
      reportError('Could not load X', { weird: true }, 1_000);
      assert.deepEqual(shown[0], {
        tone: 'error',
        title: 'Could not stop the agent',
        body: 'Session not found',
      });
      assert.deepEqual(shown[1], {
        tone: 'error',
        title: 'Could not answer the request',
        body: 'network down',
      });
      assert.deepEqual(shown[2], { tone: 'error', title: 'Could not load X' });
    } finally {
      off();
      restore();
    }
  });

  it('does not repeat the same failure within 5 seconds', () => {
    const restore = quietConsole();
    const shown: ErrorToast[] = [];
    const off = setErrorReporter((t) => shown.push(t));
    try {
      reportError('Could not load the counts', new Error('a'), 100_000);
      reportError('Could not load the counts', new Error('b'), 102_000);
      reportError('Could not load the counts', new Error('c'), 106_000);
      assert.deepEqual(
        shown.map((t) => t.body),
        ['a', 'c'],
      );
    } finally {
      off();
      restore();
    }
  });

  it('is safe before the screen is ready, and once taken off', () => {
    const restore = quietConsole();
    try {
      const shown: ErrorToast[] = [];
      const off = setErrorReporter((t) => shown.push(t));
      off();
      reportError('Nobody listening', new Error('x'), 200_000);
      assert.equal(shown.length, 0);
      assert.equal(errorText(new Error('')), undefined);
      assert.equal(errorText(42), undefined);
    } finally {
      restore();
    }
  });
});
