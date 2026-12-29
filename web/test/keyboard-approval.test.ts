import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ApprovalRequest } from '@sink/shared';
import { keyboardApproval } from '../src/lib/keyboard-approval.ts';

const ask = (id: string, sessionId: string, minute: number, more: Partial<ApprovalRequest> = {}) =>
  ({
    id,
    sessionId,
    status: 'pending',
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    options: [],
    ...more,
  }) as unknown as ApprovalRequest;

const older = ask('older', 'other-chat', 1);
const mine = ask('mine', 'my-chat', 2);
const later = ask('later', 'my-chat', 3);

describe('The request that Approve and Deny on the keyboard answer', () => {
  it('is the one in the chat on the screen, never an older one in another chat', () => {
    const got = keyboardApproval([later, older, mine], { allShown: false, chatShown: 'my-chat' });
    assert.equal(got?.id, 'mine');
  });
  it('is none while no request is on the screen', () => {
    assert.equal(keyboardApproval([older], { allShown: false, chatShown: 'my-chat' }), null);
    assert.equal(keyboardApproval([older], { allShown: false, chatShown: null }), null);
  });
  it('is the oldest of all while the Approvals Panel shows them', () => {
    const got = keyboardApproval([mine, older], { allShown: true, chatShown: 'my-chat' });
    assert.equal(got?.id, 'older');
  });
  it('is never a question, nor the request that waits behind one', () => {
    const question = ask('question', 'my-chat', 0, { isFreeformQuestion: true });
    const screen = { allShown: false, chatShown: 'my-chat' };
    assert.equal(keyboardApproval([question, mine], screen), null);
    assert.equal(keyboardApproval([question, mine], { ...screen, allShown: true })?.id, 'mine');
  });
});
