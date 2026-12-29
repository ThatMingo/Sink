import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessConnectionState, HarnessId, HarnessStatus } from '@sink/shared';
import {
  blankChatHarness,
  missingForChat,
  namesInWords,
  shownHarnessIds,
} from '../src/lib/shown-harnesses';

const harness = (id: HarnessId, connectionState: HarnessConnectionState) =>
  ({
    id,
    connectionState,
    installed: connectionState === 'connected' || connectionState === 'disconnected',
  }) as HarnessStatus;

describe('harnesses that are not installed', () => {
  it('are in no list; one that is installed but not connected is', () => {
    assert.deepEqual(
      shownHarnessIds(
        [],
        [
          harness('pi', 'not_installed'),
          harness('codex', 'disconnected'),
          harness('claude', 'connected'),
          harness('dsh', 'not_installed'),
        ],
      ),
      ['codex', 'claude'],
    );
  });

  it('stay while Sink still looks, so nothing disappears for a moment after Sink starts', () => {
    assert.deepEqual(shownHarnessIds([], [harness('pi', 'checking')]), ['pi']);
  });

  it('a Blank Chat takes the picked one, then the default one, only while it is installed', () => {
    const all = [
      harness('pi', 'not_installed'),
      harness('codex', 'disconnected'),
      harness('claude', 'connected'),
    ];
    assert.equal(blankChatHarness('codex', 'claude', [], all), 'codex', 'picked by hand: it stays');
    assert.equal(blankChatHarness('pi', 'claude', [], all), 'claude');
    assert.equal(blankChatHarness(null, 'pi', [], all), 'claude', 'the first connected one');
    assert.equal(
      blankChatHarness(null, 'pi', [], all.slice(0, 2)),
      'codex',
      'else the first installed one',
    );
    assert.equal(blankChatHarness(null, 'pi', [], all.slice(0, 1)), null);
  });

  it('a default harness that cannot work gives way to one that can (owner, 2026-12-27)', () => {
    const claude = harness('claude', 'disconnected');
    assert.equal(blankChatHarness(null, 'claude', [], [harness('pi', 'connected'), claude]), 'pi');
    const none = [harness('pi', 'disconnected'), claude];
    assert.equal(blankChatHarness(null, 'claude', [], none), 'claude', 'none works: the default');
    const both = [harness('pi', 'connected'), harness('claude', 'connected')];
    assert.equal(blankChatHarness(null, 'claude', [], both), 'claude', 'it works again');
    assert.equal(
      blankChatHarness(null, 'claude', [], [both[0], harness('claude', 'checking')]),
      'claude',
      'nothing jumps while Sink still looks',
    );
  });

  it('never gives a Blank Chat to dsh, which has its own page', () => {
    assert.equal(blankChatHarness(null, 'dsh', [], [harness('dsh', 'connected')]), null);
  });

  it('names in a sentence', () => {
    assert.equal(namesInWords([]), '');
    assert.equal(namesInWords(['Pi']), 'Pi');
    assert.equal(namesInWords(['Codex', 'Pi']), 'Codex and Pi');
    assert.equal(namesInWords(['Codex', 'Pi', 'dsh']), 'Codex, Pi and dsh');
  });
});

describe('what a chat still needs', () => {
  const need = (id: HarnessId | null, all: HarnessStatus[]) => missingForChat(id, [], all);

  it('a harness first, while none that chats is installed', () => {
    const got = need(null, [harness('pi', 'not_installed'), harness('dsh', 'connected')]);
    assert.equal(got?.title, 'No harness is installed');
    assert.equal(got?.action.section, 'harnesses');
  });

  it('then a model: from a provider, or for some harnesses from their own sign-in', () => {
    const pi = { ...harness('pi', 'disconnected'), modelsFrom: 'provider' } as HarnessStatus;
    assert.equal(need('pi', [pi])?.title, 'Pi has no models yet');
    assert.equal(need('pi', [pi])?.action.section, 'providers');
    const codex = { ...pi, id: 'codex', modelsFrom: 'sign-in-or-provider' } as HarnessStatus;
    assert.equal(need('codex', [codex])?.action.section, 'harnesses');
    assert.match(need('codex', [codex])?.line ?? '', /^Sign in/);
  });

  it('else the reason the harness gives', () => {
    const acp = { ...harness('pi', 'disconnected'), disconnectReason: 'It ended.' };
    assert.equal(need('pi', [acp])?.line, 'It ended.');
  });

  it('nothing when it can chat, and while Sink still looks', () => {
    assert.equal(need('pi', [harness('pi', 'connected')]), null);
    assert.equal(need('pi', [harness('pi', 'checking')]), null);
    assert.equal(need('pi', []), null);
  });
});
