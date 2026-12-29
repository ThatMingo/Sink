import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { makeRoots } from '../../workspace/src/paths.js';
import { createWorkspaceService, type WorkspaceService } from '../../workspace/src/server.js';
import { launchAgentProgram } from '../src/agents/launch.js';
import { WorkspaceClient } from '../src/workspace/client.js';
import { setWorkspaceHost } from '../src/workspace/host.js';

// Review M2, third check: Sink gives up waiting for a program's start after its time limit, but the start may still
// happen in the Workspace: the request arrived late, or the Workspace's answer (with the program's id) did. Then
// nobody knew the program, and it kept running. Sink now names each start, and tells the Workspace it gave up on it.

const TOKEN = 'test-start-timeout-token-0123456789abcdef-0123456789';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a start Sink gave up on never leaves a program running', () => {
  let tmp: string;
  let service: WorkspaceService;
  let proxy: http.Server;
  /** How the slow network between Sink and the Workspace treats a program start. */
  let slow: 'reply' | 'request' = 'reply';

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-start-late-'));
    service = createWorkspaceService({ token: TOKEN, roots: makeRoots([tmp]), build: 'test' });
    await new Promise<void>((r) => service.server.listen(0, '127.0.0.1', r));
    const target = service.server.address() as AddressInfo;
    // Passes every request on; a program start is held up on the way in or on the way back. Sink hanging up is not
    // passed on: a network that lost the answer doesn't tell the Workspace either.
    proxy = http.createServer((req, res) => {
      const isStart = req.method === 'POST' && req.url === '/v1/programs';
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const forward = () => {
          const up = http.request(
            {
              host: '127.0.0.1',
              port: target.port,
              method: req.method,
              path: req.url,
              headers: req.headers,
            },
            (upRes) => {
              const parts: Buffer[] = [];
              upRes.on('data', (c: Buffer) => parts.push(c));
              upRes.on('end', () => {
                const reply = () => {
                  if (res.destroyed) return;
                  res.writeHead(upRes.statusCode ?? 500, upRes.headers);
                  res.end(Buffer.concat(parts));
                };
                if (isStart && slow === 'reply') setTimeout(reply, 1500);
                else reply();
              });
            },
          );
          up.on('error', () => res.destroy());
          up.end(Buffer.concat(chunks));
        };
        if (isStart && slow === 'request') setTimeout(forward, 1500);
        else forward();
      });
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const client = new WorkspaceClient(
      { url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, token: TOKEN },
      { timeoutMs: 500 },
    );
    setWorkspaceHost({ client, roots: [tmp], ready: async () => {}, problem: null });
  });
  after(async () => {
    setWorkspaceHost(null);
    proxy.closeAllConnections();
    await new Promise((r) => proxy.close(r));
    await service.shutdown(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  for (const how of ['reply', 'request'] as const)
    it(`when the ${how === 'reply' ? "Workspace's answer" : 'start request'} came too late`, async () => {
      slow = how;
      for (let round = 0; round < 3; round++) {
        const child = launchAgentProgram('sleep', ['1000'], {
          cwd: tmp,
          env: { PATH: '/usr/local/bin:/usr/bin:/bin' },
        });
        const errors: Error[] = [];
        child.on('error', (err: Error) => errors.push(err));
        await new Promise((resolve) => child.once('close', resolve));
        assert.equal(errors.length, 1, 'Sink says the start failed');
        // The late start reaches the Workspace 1.5 s after it was sent; give it time to land and be stopped.
        let running = service.programs.tracked().filter((p) => p.running);
        for (
          const until = Date.now() + 5000;
          running.length > 0 && Date.now() < until;
          await sleep(50)
        )
          running = service.programs.tracked().filter((p) => p.running);
        await sleep(1700);
        running = service.programs.tracked().filter((p) => p.running);
        assert.deepEqual(
          running.map((p) => p.command),
          [],
          `round ${round}: no program left running`,
        );
      }
    });
});
