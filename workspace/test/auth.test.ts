import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  type WorkspaceErrorBody,
  type WorkspaceHello,
} from '@sink/shared';
import { readWorkspaceConfig } from '../src/config.js';
import { TOKEN, startService, type Running } from './helpers.js';

// M1 (SINK-ARCHITECTURE.md, sections 5.2 and 5.6): every request needs the workspace token and the same protocol
// number; anything else gets no work and a plain answer.

describe('Workspace service: token and version', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  it('answers the health check without a token, and says nothing more', async () => {
    const res = await fetch(`${ws.base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });

  it('refuses a missing or wrong token', async () => {
    for (const authorization of [
      undefined,
      `Bearer ${TOKEN}x`,
      `Bearer ${TOKEN.slice(1)}`,
      TOKEN,
      'Bearer ',
    ]) {
      const res = await fetch(`${ws.base}/v1/hello`, {
        headers: {
          ...(authorization !== undefined ? { authorization } : {}),
          [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        },
      });
      assert.equal(res.status, 401, String(authorization));
      const body = (await res.json()) as WorkspaceErrorBody;
      assert.equal(body.error.kind, 'bad_token');
      assert.equal(body.error.build, undefined, 'no build id for a caller without the token');
    }
  });

  it('refuses a different protocol number, and says which one it speaks', async () => {
    for (const protocol of [undefined, String(WORKSPACE_PROTOCOL + 1), '0', '1.0']) {
      const res = await fetch(`${ws.base}/v1/hello`, {
        headers: {
          authorization: `Bearer ${TOKEN}`,
          ...(protocol !== undefined ? { [WORKSPACE_PROTOCOL_HEADER]: protocol } : {}),
        },
      });
      assert.equal(res.status, 409, String(protocol));
      const body = (await res.json()) as WorkspaceErrorBody;
      assert.equal(body.error.kind, 'version_mismatch');
      assert.equal(body.error.protocol, WORKSPACE_PROTOCOL);
      assert.equal(body.error.build, 'test-build');
    }
  });

  it('says hello with its protocol, build and folders, also in the headers', async () => {
    const res = await ws.call('/v1/hello');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get(WORKSPACE_PROTOCOL_HEADER), String(WORKSPACE_PROTOCOL));
    assert.equal(res.headers.get(WORKSPACE_BUILD_HEADER), 'test-build');
    const hello = (await res.json()) as WorkspaceHello;
    // Another one at every start, the same until then (Restart Workspace, server/test/agents-box.test.ts).
    const { instance } = hello;
    assert.match(instance, /^[0-9a-f-]{36}$/);
    assert.equal(
      ((await (await ws.call('/v1/hello')).json()) as WorkspaceHello).instance,
      instance,
    );
    assert.deepEqual(hello, {
      instance,
      protocol: WORKSPACE_PROTOCOL,
      build: 'test-build',
      roots: [ws.root, ws.other],
      contained: ws.cgroup !== null,
    });
  });

  it('answers an unknown address with not_found, and a wrong method with bad_request', async () => {
    const unknown = await ws.call('/v1/nothing');
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as WorkspaceErrorBody).error.kind, 'not_found');
    const wrong = await ws.call('/v1/hello', { method: 'DELETE' });
    assert.equal(wrong.status, 400);
    assert.equal(((await wrong.json()) as WorkspaceErrorBody).error.kind, 'bad_request');
  });
});

describe('Workspace service: its settings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ws-config-'));
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('needs a long enough token, at least one folder, and a plain address', () => {
    const good = { SINK_WORKSPACE_TOKEN: TOKEN, SINK_WORKSPACE_ROOTS: `${tmp}:/projects` };
    assert.deepEqual(readWorkspaceConfig(good), {
      token: TOKEN,
      roots: [tmp, '/projects'],
      host: '0.0.0.0',
      port: 7070,
      build: 'dev',
      cgroup: null,
      packages: null,
    });
    // Only a box with a helper names both places.
    assert.equal(readWorkspaceConfig({ ...good, SINK_WORKSPACE_STATE: '/s' }).packages, null);
    assert.deepEqual(
      readWorkspaceConfig({
        ...good,
        SINK_WORKSPACE_STATE: '/s',
        SINK_WORKSPACE_BOX_PACKAGES: '/b',
      }).packages,
      { stateDir: '/s', boxFile: '/b' },
    );
    assert.equal(
      readWorkspaceConfig({ ...good, SINK_WORKSPACE_CGROUP: '/sys/fs/cgroup/sink-workspace-7/' })
        .cgroup,
      '/sys/fs/cgroup/sink-workspace-7/',
    );
    assert.throws(
      () => readWorkspaceConfig({ ...good, SINK_WORKSPACE_CGROUP: 'relative/path' }),
      /SINK_WORKSPACE_CGROUP/,
    );
    assert.throws(
      () => readWorkspaceConfig({ ...good, SINK_WORKSPACE_TOKEN: 'short' }),
      /SINK_WORKSPACE_TOKEN/,
    );
    assert.throws(
      () => readWorkspaceConfig({ ...good, SINK_WORKSPACE_ROOTS: '' }),
      /SINK_WORKSPACE_ROOTS/,
    );
    assert.throws(
      () => readWorkspaceConfig({ ...good, SINK_WORKSPACE_LISTEN: '7070' }),
      /address:port/,
    );
    assert.equal(readWorkspaceConfig({ ...good, SINK_WORKSPACE_LISTEN: '127.0.0.1:9' }).port, 9);
  });

  it('starts as a program, and refuses to start without a token', async () => {
    const main = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
    const port = await new Promise<number>((resolve) => {
      const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as net.AddressInfo).port;
        probe.close(() => resolve(p));
      });
    });
    const run = (env: Record<string, string>) =>
      spawn(process.execPath, ['--import', 'tsx', main], {
        env: { PATH: process.env.PATH ?? '', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

    const refused = run({ SINK_WORKSPACE_ROOTS: tmp });
    let refusedText = '';
    refused.stderr.on('data', (d: Buffer) => (refusedText += d.toString()));
    const code = await new Promise<number | null>((resolve) => refused.on('exit', resolve));
    assert.equal(code, 2);
    assert.match(refusedText, /SINK_WORKSPACE_TOKEN/);

    const child = run({
      SINK_WORKSPACE_TOKEN: TOKEN,
      SINK_WORKSPACE_ROOTS: tmp,
      SINK_WORKSPACE_LISTEN: `127.0.0.1:${port}`,
      SINK_BUILD: 'abc123',
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.on('data', (d: Buffer) => d.toString().includes('listening') && resolve());
        child.on('exit', (c) => reject(new Error(`exited ${c}`)));
      });
      const res = await fetch(`http://127.0.0.1:${port}/v1/hello`, {
        headers: {
          authorization: `Bearer ${TOKEN}`,
          [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
        },
      });
      assert.equal(((await res.json()) as WorkspaceHello).build, 'abc123');
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.on('exit', resolve));
    }
  });
});
