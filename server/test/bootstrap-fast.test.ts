import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import type { BootstrapResponse } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

it("Sink opens with what it knows, and doesn't wait for a slow look at the harnesses' sessions", async () => {
  const ws = createTestWorkspace();
  let answer: () => void = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  const claude = createMockConnector('claude');
  claude.listSessions = async () => {
    await slow;
    return [{ externalSessionId: 'from-outside', title: 'Started in a terminal' }] as never;
  };
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: { claude, codex: createMockConnector('codex'), pi: createMockConnector('pi') },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}/api`;
  try {
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
    });
    const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0] };
    const made = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'new', name: 'quick' }),
    });
    assert.ok(made.ok);

    const start = Date.now();
    const first = await fetch(`${base}/bootstrap`, { headers });
    const known = (await first.json()) as BootstrapResponse;
    assert.ok(Date.now() - start < 1000, 'it used to wait up to 2.5 seconds here');
    assert.deepEqual(
      known.projects.map((p) => p.name),
      ['quick'],
    );
    assert.equal(known.sessions.length, 0);

    const looking = fetch(`${base}/bootstrap/look-again`, { method: 'POST', headers });
    answer();
    const fresh = (await (await looking).json()) as Pick<
      BootstrapResponse,
      'projects' | 'sessions'
    >;
    assert.equal(fresh.projects.length, 1);
    assert.deepEqual(
      fresh.sessions.map((s) => s.title),
      ['Started in a terminal'],
    );
  } finally {
    answer();
    await sink.close();
    ws.cleanup();
  }
});
