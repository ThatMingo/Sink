import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { DEFAULT_PHONE_ALERTS, type ServerEvent } from '@sink/shared';
import { PhonePush } from '../src/phone-push.js';

it('removes this phone’s subscription when Sink logs out while push is off on the server', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sink-phone-push-'));
  const options = {
    dataDir,
    cookieTtlMs: 86400_000,
    users: { admin: 'test' },
    report: (message: string) => assert.fail(message),
  };
  const enabled = { ...options, contact: 'sink-test@example.com' };
  const user = { username: 'admin' };
  const phone = { id: 'phone', user };
  const otherPhone = { id: 'other-phone', user };
  const keys = {
    p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
  try {
    const first = new PhonePush(enabled);
    const publicKey = first.status(phone).publicKey;
    assert.ok(publicKey);
    first.replace(phone, { endpoint: 'https://fcm.googleapis.com/fcm/send/first', keys });
    first.replace(otherPhone, { endpoint: 'https://fcm.googleapis.com/fcm/send/second', keys });
    assert.equal(statSync(path.join(dataDir, 'phone-push.json')).mode & 0o777, 0o600);

    const paused = new PhonePush(options);
    assert.deepEqual(paused.status(phone), {
      publicKey: null,
      endpoint: null,
      alerts: DEFAULT_PHONE_ALERTS,
    });
    paused.remove(phone.id);

    const restarted = new PhonePush(enabled);
    assert.deepEqual(restarted.status(phone), {
      publicKey,
      endpoint: null,
      alerts: DEFAULT_PHONE_ALERTS,
    });
    assert.equal(
      restarted.status(otherPhone).endpoint,
      'https://fcm.googleapis.com/fcm/send/second',
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it('tells each phone only what it chose, and an older file keeps finished and approval', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sink-phone-push-'));
  const sent: string[] = [];
  const make = () =>
    new PhonePush({
      dataDir,
      cookieTtlMs: 86400_000,
      users: { admin: 'test' },
      contact: 'sink-test@example.com',
      report: (message: string) => assert.fail(message),
      send: (async (push: { endpoint: string }, body: string) => {
        sent.push(`${path.basename(push.endpoint)}: ${JSON.parse(body).title}`);
      }) as never,
    });
  const user = { username: 'admin' };
  const push = (name: string) => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + name,
    keys: {
      p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
  const ended = (status: string, waitsForAgents?: boolean) =>
    ({
      type: 'turn_completed',
      sessionId: 's',
      turn: { id: 't', status, waitsForAgents },
    }) as unknown as ServerEvent;
  const approval = {
    type: 'approval_requested',
    approval: { id: 'a', sessionId: 's' },
  } as unknown as ServerEvent;
  const tell = (from: PhonePush, event: ServerEvent) => {
    sent.length = 0;
    from.notify(event, () => false);
    return [...sent].sort();
  };
  try {
    const first = make();
    first.replace({ id: 'old', user }, push('old'));
    first.replace({ id: 'failures', user }, push('failures'), {
      finished: false,
      failed: true,
      approval: false,
    });
    // The first phone's entry as Sink wrote it before the choice existed.
    const file = path.join(dataDir, 'phone-push.json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    delete saved.subscriptions[0].alerts;
    writeFileSync(file, JSON.stringify(saved));

    const again = make();
    assert.deepEqual(again.status({ id: 'old', user }).alerts, DEFAULT_PHONE_ALERTS);
    assert.equal(again.status({ id: 'failures', user }).alerts.failed, true);
    assert.deepEqual(tell(again, ended('completed')), ['old: Turn finished']);
    assert.deepEqual(tell(again, ended('completed', true)), []);
    assert.deepEqual(tell(again, ended('failed')), ['failures: Turn failed']);
    assert.deepEqual(tell(again, ended('rate_limited')), ['failures: Turn failed']);
    assert.deepEqual(tell(again, ended('interrupted')), []);
    assert.deepEqual(tell(again, approval), ['old: Approval needed']);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
