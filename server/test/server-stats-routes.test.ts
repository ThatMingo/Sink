import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { ImportSettingsRequest, ServerNumbers } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { LiteLLMManager } from '../src/litellm.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

// LOCAL-MODELS.md; going public, step 12: Server Stats' address for an own server's numbers, and Import carrying each
// server's rows with it.

const row = (id: string, name: string, field: string) => ({
  id,
  name,
  value: { field },
  extras: [],
  format: 'num' as const,
  style: 'number' as const,
  scale: {},
});

async function withSink(
  run: (s: {
    ws: ReturnType<typeof createTestWorkspace>;
    base: string;
    headers: Record<string, string>;
  }) => Promise<void>,
) {
  const ws = createTestWorkspace();
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: new LiteLLMManager(ws.config, ws.store),
    connectors: {
      claude: createMockConnector('claude'),
      codex: createMockConnector('codex'),
      pi: createMockConnector('pi'),
    },
  });
  await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
    });
    const headers = {
      Cookie: login.headers.get('set-cookie')!.split(';')[0]!,
      Origin: base,
      'Content-Type': 'application/json',
    };
    await run({ ws, base, headers });
  } finally {
    await new Promise<void>((r) => sink.server.close(() => r()));
    ws.cleanup();
  }
}

describe('Server Stats routes (step 12)', () => {
  it("reads an own server's numbers only while its Server Stats is on", async () => {
    const box = http.createServer((req, res) => {
      if (req.url === '/metrics') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('requests_running 2\n');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => box.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${(box.address() as AddressInfo).port}`;
    try {
      await withSink(async ({ ws, base, headers }) => {
        const req = { name: 'Box', type: 'own' as const, formats: [], address };
        const added = ws.store.providers.add(req);
        const off = await fetch(`${base}/api/providers/${added.id}/numbers`, { headers });
        assert.equal(off.status, 409);
        assert.match(((await off.json()) as { error?: string }).error ?? '', /Server Stats is Off/);

        ws.store.providers.update(added.id, { ...req, stats: {} });
        const on = (await (
          await fetch(`${base}/api/providers/${added.id}/numbers`, { headers })
        ).json()) as ServerNumbers;
        assert.equal(on.state, 'running');
        assert.equal(on.fields?.requests_running, 2);
      });
    } finally {
      await new Promise<void>((r) => box.close(() => r()));
    }
  });

  it("Import puts each server's rows under its id here, and checks them before saving anything", async () => {
    await withSink(async ({ ws, base, headers }) => {
      const mac = ws.store.providers.add({
        name: 'Mac',
        type: 'own',
        formats: [],
        address: 'http://mac.lan:8000',
        stats: {},
      });
      const body: ImportSettingsRequest = {
        patch: {},
        providers: [
          {
            provider: {
              name: 'Box',
              type: 'own',
              formats: [],
              address: 'http://box.lan:9000',
              localModels: true,
              stats: {},
            },
          },
        ],
        statsRows: [
          { providerName: 'box', rows: [row('up', 'Up', 'up')] },
          { providerName: 'Mac', rows: [row('req', 'Requests', 'req')] },
          { providerName: 'Nobody', rows: [row('x', 'X', 'x')] },
        ],
      };
      const bad = await fetch(`${base}/api/settings/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...body,
          statsRows: [{ providerName: 'Mac', rows: [{ name: 'broken' }] }],
        }),
      });
      assert.equal(bad.status, 400);
      assert.ok(
        !ws.store.getSettings().providers.some((p) => p.name === 'Box'),
        'nothing was saved',
      );

      const res = await fetch(`${base}/api/settings/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 200);
      const settings = ws.store.getSettings();
      const box = settings.providers.find((p) => p.name === 'Box');
      assert.ok(box);
      assert.deepEqual(
        settings.serverStats.rows[box.id]?.map((r) => r.id),
        ['up'],
      );
      assert.deepEqual(
        settings.serverStats.rows[mac.id]?.map((r) => r.id),
        ['req'],
      );
      assert.equal(
        Object.keys(settings.serverStats.rows).length,
        2,
        'no rows for a server not here',
      );
    });
  });
});
