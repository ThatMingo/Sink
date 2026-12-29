import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessStatus, RunningHarnessProcess, Session } from '@sink/shared';
import { closeNote, dotLabel, programOfChat } from '../src/lib/chat-program';

const program = (processId: string, ...activeSessionIds: string[]) =>
  ({ processId, projectPath: '/p', projectId: 'p', activeSessionIds }) as RunningHarnessProcess;
const harness = (...runningProcesses: RunningHarnessProcess[]) =>
  ({ id: 'claude', connectionState: 'connected', runningProcesses }) as unknown as HarnessStatus;
const chat = (id: string, signs: Partial<Session['signs']> = {}) =>
  ({ id, harnessId: 'claude', signs }) as Session;

describe("a chat's own harness program", () => {
  it('is never one of another chat in the same project', () => {
    const running = [harness(program('x', 'a'), program('y', 'b'))];
    assert.equal(programOfChat(chat('b'), running)?.processId, 'y');
    assert.equal(programOfChat(chat('c'), running), null);
  });

  it('Close is grayed out while a chat of it works, and names the other chats it is for', () => {
    const own = program('x', 'a');
    const shared = program('x', 'a', 'b');
    const say = (p: RunningHarnessProcess, ...chats: Session[]) => closeNote(chats[0], p, chats);
    assert.deepEqual(say(own, chat('a'), chat('b', { working: true })), { disabled: false });
    assert.deepEqual(say(own, chat('a', { agentsWorking: true })), {
      disabled: true,
      second: 'This chat is working',
    });
    assert.deepEqual(say(shared, chat('a'), chat('b', { working: true })), {
      disabled: true,
      second: 'Another chat that shares it is working',
    });
    assert.deepEqual(say(shared, chat('a'), chat('b')), {
      disabled: false,
      second: 'Also for 1 other chat',
    });
  });

  it('the dot says on, off, or why the harness is not connected', () => {
    assert.equal(dotLabel('Claude Code', true, harness()), 'Claude Code is on');
    assert.equal(dotLabel('Claude Code', false, harness()), 'Claude Code is off');
    const missing = { connectionState: 'not_installed', statusLabel: 'Not installed' };
    assert.equal(
      dotLabel('Codex', false, missing as HarnessStatus),
      "Codex isn't connected: Not installed",
    );
  });
});
