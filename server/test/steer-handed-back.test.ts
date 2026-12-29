// Stop hands back the steered messages Pi never gave to its agent, only as text. The right ones have to go back to the
// queue: a mixed up one is a message the agent never saw, shown as sent, and another one sent twice.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Attachment, QueuedMessage, Session, Turn } from '@sink/shared';
import type { ConnectorTurnEvent } from '../src/connectors/types.js';
import { buildUserPromptPayload, undeliveredSteers } from '../src/connectors/pi/events.js';
import { requeueUndelivered, steerSession } from '../src/sessions/queue.js';

const pasted = (textContent: string) => ({ kind: 'pasted_text', textContent }) as Attachment;
/** A steered message as the Pi connector writes it down. */
const sent = (steerId: string, text: string, attachments: Attachment[] = []) => ({
  steerId,
  message: buildUserPromptPayload(text, attachments).message,
});

describe('Which steered messages Pi hands back', () => {
  it('finds the message itself, not a newer one that begins the same and has an attachment', () => {
    const steered = [sent('a', 'fix the bug'), sent('b', 'fix', [pasted('notes')])];
    assert.deepEqual(undeliveredSteers(steered, ['fix the bug']), ['a']);
    assert.deepEqual(undeliveredSteers(steered, ['fix\n\nnotes']), ['b']);
    assert.deepEqual(undeliveredSteers(steered, ['fix the bug', 'fix\n\nnotes']), ['a', 'b']);
    assert.deepEqual(undeliveredSteers(steered, []), []);
  });

  it('finds a message that is only an attachment', () => {
    const steered = [sent('a', '', [pasted('one')]), sent('b', '', [pasted('two')])];
    assert.deepEqual(undeliveredSteers(steered, ['two']), ['b']);
    assert.deepEqual(undeliveredSteers([steered[1], steered[0]], ['two']), ['b']);
  });

  it('of two with the same words, the later one is still there', () => {
    const steered = [sent('a', 'go on'), sent('b', 'go on')];
    assert.deepEqual(undeliveredSteers(steered, ['go on']), ['b']);
    assert.deepEqual(undeliveredSteers(steered, ['go on', 'go on']), ['a', 'b']);
  });

  it('a skill or prompt template comes back written out, and still is the right one', () => {
    const steered = [sent('a', '/review'), sent('b', 'and be quick'), sent('c', '/skill:tests x')];
    assert.deepEqual(undeliveredSteers(steered, ['and be quick', 'Write tests for x']), ['b', 'c']);
    assert.deepEqual(undeliveredSteers(steered, ['Review it', 'and be quick', 'Write tests']), [
      'a',
      'b',
      'c',
    ]);
  });

  it('what an add-on of Pi queued itself is nobody’s message', () => {
    assert.deepEqual(undeliveredSteers([sent('a', 'mine')], ['from an add-on']), []);
  });
});

describe('Steered messages that come back', () => {
  /** A session manager with just what steering needs; `steer` is the harness. */
  function manager(steer: (steerId: string, emit: (e: ConnectorTurnEvent) => void) => boolean) {
    const queued = (id: string, text: string): QueuedMessage => ({
      id,
      sessionId: 's',
      text,
      attachments: [],
      createdAt: '1',
      updatedAt: '1',
    });
    const session = {
      id: 's',
      queuedMessages: [queued('q1', 'one'), queued('q2', 'two')],
    } as unknown as Session;
    const state = { sessionId: 's', turn: { id: 't', status: 'streaming', workItems: [] } };
    const turn = state.turn as unknown as Turn;
    const emit = (e: ConnectorTurnEvent) => {
      if (e.type === 'steer_undelivered') requeueUndelivered(sm, state as never, e.steerIds);
    };
    const sm = {
      store: { getSession: () => session, upsertSession: (s: Session) => s },
      activeTurns: new Map([['s', state]]),
      steeringItems: new Set(),
      steeringSessions: new Set(),
      hydrateAttachments: (a: Attachment[]) => a,
      assertAttachmentsAccepted: () => undefined,
      broadcast: () => undefined,
      persistTurn: () => undefined,
      connector: () => ({
        steerTurn: async (_s: string, _t: string, _a: Attachment[], id: string) => steer(id, emit),
      }),
      recordSteeredMessage: (_state: unknown, id: string, text: string, attachments: []) =>
        turn.workItems.push({ id, type: 'steer', text, attachments, createdAt: '1' }),
    } as never;
    return { sm, session, turn, emit };
  }
  const texts = (s: Session) => s.queuedMessages.map((q) => q.text);

  it('only the one handed back returns to the queue, in front', async () => {
    const ids: string[] = [];
    const { sm, session, turn, emit } = manager((id) => ids.push(id) > 0);
    assert.equal(await steerSession(sm, 's', '', [], 'q1'), true);
    assert.equal(await steerSession(sm, 's', '', [], 'q2'), true);
    assert.deepEqual(texts(session), []);
    emit({ type: 'steer_undelivered', steerIds: [ids[0]] });
    assert.deepEqual(texts(session), ['one']);
    assert.deepEqual(
      turn.workItems.map((i) => i.type === 'steer' && i.text),
      ['two'],
    );
  });

  it('one handed back before Sink read that Pi took it stays queued, once', async () => {
    const { sm, session, turn } = manager((id, emit) => {
      emit({ type: 'steer_undelivered', steerIds: [id] });
      return true;
    });
    assert.equal(await steerSession(sm, 's', '', [], 'q1'), false);
    assert.deepEqual(texts(session), ['one', 'two']);
    assert.equal(turn.workItems.length, 0);
  });
});
