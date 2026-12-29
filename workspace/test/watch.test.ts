import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import {
  WORKSPACE_PROTOCOL,
  WORKSPACE_PROTOCOL_HEADER,
  type WorkspaceWatchMessage,
} from '@sink/shared';
import { TOKEN, q, startService, type Running } from './helpers.js';

// M2 (M2-PLAN.md, step M2a): watching a folder over a live connection, so the Files Panel, the Code Editor and the
// Git Panel follow what agents change, now that the files live in the workspace box.

interface Watch {
  messages: WorkspaceWatchMessage[];
  names(): Set<string>;
  until(test: () => boolean, ms?: number): Promise<void>;
  closed: Promise<number>;
  ws: WebSocket;
}

function watch(svc: Running, query: string, token = TOKEN): Promise<Watch> {
  const ws = new WebSocket(`${svc.base.replace('http', 'ws')}/v1/fs/watch?${query}`, {
    headers: {
      authorization: `Bearer ${token}`,
      [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
    },
  });
  const messages: WorkspaceWatchMessage[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    messages.push(JSON.parse(String(raw)) as WorkspaceWatchMessage);
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
  const result: Watch = {
    ws,
    messages,
    closed,
    names: () => new Set(messages.flatMap((m) => (m.type === 'changes' ? m.names : []))),
    until: (test, ms = 3000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`timed out: ${JSON.stringify(messages)}`)),
          ms,
        );
        const check = () => {
          if (test()) {
            clearTimeout(timer);
            resolve();
          } else waiters.push(check);
        };
        check();
      }),
  };
  return new Promise((resolve, reject) => {
    ws.once('unexpected-response', (_req, res) => reject(new Error(`status ${res.statusCode}`)));
    ws.once('error', reject);
    ws.once('open', () => resolve(result));
  });
}

/** Writes the file, again every half second, until the watch names it (at most 5 seconds). */
async function writeUntilSeen(w: Watch, file: string, name: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    fs.writeFileSync(file, `x${i}`);
    try {
      await w.until(() => w.names().has(name), 500);
      return;
    } catch {
      // not yet: write again
    }
  }
  await w.until(() => w.names().has(name), 500);
}

describe('workspace service: watching folders', () => {
  let svc: Running;
  before(async () => {
    svc = await startService();
  });
  after(() => svc.close());

  it('says it is ready, then sends what changed inside the folder, gathered', async () => {
    fs.mkdirSync(path.join(svc.root, 'w1', 'deep'), { recursive: true });
    const w = await watch(svc, `path=${q(path.join(svc.root, 'w1'))}&recursive=1`);
    await w.until(() => w.messages.length > 0);
    assert.deepEqual(w.messages[0], {
      type: 'ready',
      protocol: WORKSPACE_PROTOCOL,
      build: 'test-build',
    });
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(svc.root, 'w1', `f${i}.txt`), 'x');
    fs.writeFileSync(path.join(svc.root, 'w1', 'deep', 'inner.txt'), 'x');
    await w.until(() => w.names().has('f19.txt') && w.names().has('deep/inner.txt'));
    // 21 files written at once arrive in a few messages, not one each.
    assert.ok(w.messages.length < 10, `${w.messages.length} messages`);
    w.ws.close();
    await w.closed;
  });

  it('without recursive, follows the folder itself only', async () => {
    fs.mkdirSync(path.join(svc.root, 'w2', 'deep'), { recursive: true });
    const w = await watch(svc, `path=${q(path.join(svc.root, 'w2'))}`);
    await w.until(() => w.messages.length > 0);
    fs.writeFileSync(path.join(svc.root, 'w2', 'deep', 'inner.txt'), 'x');
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(svc.root, 'w2', 'top.txt'), 'x');
    await w.until(() => w.names().has('top.txt'));
    assert.ok(!w.names().has('deep/inner.txt'));
    w.ws.close();
    await w.closed;
  });

  it('stops watching when the caller goes away', async () => {
    fs.mkdirSync(path.join(svc.root, 'w3'));
    const w = await watch(svc, `path=${q(path.join(svc.root, 'w3'))}&recursive=1`);
    await w.until(() => w.messages.length > 0);
    w.ws.terminate();
    await w.closed;
    // The service keeps answering and a new watch on the same folder works.
    const again = await watch(svc, `path=${q(path.join(svc.root, 'w3'))}&recursive=1`);
    // Wait for the service's ready, then write until the change shows: on a Mac the system's watcher can take a
    // moment after it starts before it reports changes (review M2, finding 10: one change was missed there).
    await again.until(() => again.messages.some((m) => m.type === 'ready'));
    await writeUntilSeen(again, path.join(svc.root, 'w3', 'a.txt'), 'a.txt');
    again.ws.close();
    await again.closed;
  });

  it('refuses folders outside the roots, files, missing folders and a wrong token', async () => {
    fs.writeFileSync(path.join(svc.root, 'plain.txt'), 'x');
    await assert.rejects(watch(svc, `path=${q(svc.outside)}`), /status 403/);
    await assert.rejects(watch(svc, `path=${q(path.join(svc.root, 'plain.txt'))}`), /status 400/);
    await assert.rejects(watch(svc, `path=${q(path.join(svc.root, 'nope'))}`), /status 404/);
    await assert.rejects(watch(svc, `path=${q(svc.root)}`, 'wrong'), /status 401/);
  });

  it('tells the caller when the folder is removed', async () => {
    const dir = path.join(svc.root, 'w5');
    fs.mkdirSync(dir);
    const w = await watch(svc, `path=${q(dir)}&recursive=1`);
    await w.until(() => w.messages.length > 0);
    fs.rmSync(dir, { recursive: true });
    // Linux reports the folder itself as changed (its own name), then the watch may end; either way the caller
    // hears about it and the service does not crash.
    await w.until(() => w.messages.length > 1);
    w.ws.close();
    await w.closed;
    const res = await svc.call('/health');
    assert.equal(res.status, 200);
  });
});
