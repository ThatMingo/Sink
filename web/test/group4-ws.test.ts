import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { SinkWsClient } from '../src/state/ws';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onmessage: unknown = null;
  onerror: unknown = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const g = globalThis as Record<string, unknown>;
const originalWebSocket = g.WebSocket;

describe('Group 4 — live connection in the browser', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    g.WebSocket = FakeSocket;
    g.window = { location: { protocol: 'http:', host: 'sink' } };
  });
  afterEach(() => {
    g.WebSocket = originalWebSocket;
    delete g.window;
  });

  it('SINK-51: the open session is told to the server again after a reconnect', async () => {
    const client = new SinkWsClient({ onEvent: () => {} });
    client.send({ type: 'subscribe_session', sessionId: 'old' });
    client.send({ type: 'subscribe_session', sessionId: 's1' });
    client.connect();
    FakeSocket.all[0].open();
    const subscribe = JSON.stringify({ type: 'subscribe_session', sessionId: 's1' });
    assert.deepEqual(FakeSocket.all[0].sent, [subscribe]);
    FakeSocket.all[0].drop(1006);
    await new Promise((r) => setTimeout(r, 1300));
    FakeSocket.all[1].open();
    assert.deepEqual(FakeSocket.all[1].sent, [subscribe]);
    client.disconnect();
  });

  it('SINK-50: a closed sign-in shows the sign-in screen, also when the reconnect is refused', async () => {
    let signedOut = 0;
    const client = new SinkWsClient({
      onEvent: () => {},
      onUnauthorized: () => {
        signedOut += 1;
      },
      checkSignedIn: async () => false,
    });
    client.connect();
    FakeSocket.all[0].drop(1006); // refused before it opened
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(signedOut, 1);

    const second = new SinkWsClient({ onEvent: () => {}, onUnauthorized: () => (signedOut += 1) });
    second.connect();
    FakeSocket.all[1].open();
    FakeSocket.all[1].drop(4401);
    assert.equal(signedOut, 2);
  });
});
