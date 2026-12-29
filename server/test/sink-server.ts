// Sink's real server on a port of its own, for tests that press a button the way the screen does: through its web
// address, signed in, with the connectors a test gives it.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { HarnessId, Session } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import type { HarnessConnector } from '../src/connectors/types.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

export interface SinkOnTheWeb {
  ws: TestWorkspace;
  project: { id: string; path: string };
  /** Asks one address under /api, signed in; the answer must be good unless a status is named. */
  call: (method: string, address: string, body?: unknown, status?: number) => Promise<any>;
  /** Sends a first message in a new chat with this harness. */
  startChat: (harnessId: HarnessId, text: string, more?: object) => Promise<Session>;
}

export async function withSinkServer(
  connectors: Partial<Record<HarnessId, HarnessConnector>>,
  run: (sink: SinkOnTheWeb) => Promise<void>,
  ws = createTestWorkspace(),
): Promise<void> {
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
      ...connectors,
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}/api`;
  let cookie = '';
  const call: SinkOnTheWeb['call'] = async (method, address, body, status) => {
    const res = await fetch(base + address, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (status === undefined) assert.ok(res.ok, `${method} ${address}: ${res.status} ${text}`);
    else assert.equal(res.status, status, `${method} ${address}: ${text}`);
    if (address === '/auth/login') cookie = res.headers.get('set-cookie')!.split(';')[0];
    return text ? JSON.parse(text) : null;
  };
  try {
    await call('POST', '/auth/login', { username: 'admin', password: ws.config.users.admin });
    const project = await ws.store.createNewProject('on-the-web');
    await run({
      ws,
      project,
      call,
      startChat: async (harnessId, text, more = {}) => {
        const body = { projectId: project.id, harnessId, text, ...more };
        return (await call('POST', '/sessions', body)).session;
      },
    });
  } finally {
    await sink.close();
    ws.cleanup();
  }
}
