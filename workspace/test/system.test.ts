import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type {
  WorkspaceDiskSpace,
  WorkspaceDiskUsage,
  WorkspaceErrorBody,
  WorkspacePorts,
  WorkspaceProcesses,
} from '@sink/shared';
import { q, startService, type Running } from './helpers.js';

const hasLsof = (process.env.PATH ?? '')
  .split(path.delimiter)
  .some((dir) => dir && fs.existsSync(path.join(dir, 'lsof')));

// M1 (SINK-ARCHITECTURE.md, sections 5.1 and 5.5): folder sizes, free disk space, processes and open ports now come
// from the Workspace, where the files and programs are.

describe('Workspace service: sizes, disk, processes, ports', () => {
  let ws: Running;
  before(async () => {
    ws = await startService();
  });
  after(async () => ws.close());

  it('measures a folder', async () => {
    fs.mkdirSync(path.join(ws.root, 'sized'));
    fs.writeFileSync(path.join(ws.root, 'sized', 'a.bin'), Buffer.alloc(2 * 1024 * 1024, 1));
    const res = await ws.call(`/v1/fs/du?path=${q(path.join(ws.root, 'sized'))}`);
    assert.equal(res.status, 200);
    const { bytes } = (await res.json()) as WorkspaceDiskUsage;
    assert.ok(bytes >= 2 * 1024 * 1024 && bytes < 3 * 1024 * 1024, String(bytes));
    const missing = await ws.call(`/v1/fs/du?path=${q(path.join(ws.root, 'nope'))}`);
    assert.equal(missing.status, 404);
    const outside = await ws.call(`/v1/fs/du?path=${q(ws.outside)}`);
    assert.equal(outside.status, 403);
  });

  it('tells the free disk space', async () => {
    const res = await ws.call(`/v1/disk?path=${q(ws.root)}`);
    assert.equal(res.status, 200);
    const disk = (await res.json()) as WorkspaceDiskSpace;
    assert.ok(disk.totalBytes > 0);
    assert.ok(disk.freeBytes <= disk.totalBytes);
    assert.ok(disk.availableBytes <= disk.freeBytes);
  });

  it('lists processes with their memory and command line', async () => {
    const res = await ws.call('/v1/processes');
    assert.equal(res.status, 200);
    const { processes } = (await res.json()) as WorkspaceProcesses;
    const me = processes.find((p) => p.pid === process.pid);
    assert.ok(me, 'this test is listed');
    assert.equal(me.ppid, process.ppid);
    assert.ok(me.rssKb > 0);
    assert.ok(me.command.includes('node'), me.command);
  });

  it('finds the ports a process listens on', async () => {
    const listener = net.createServer();
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const port = (listener.address() as net.AddressInfo).port;
    try {
      const res = await ws.call('/v1/ports');
      if (!hasLsof) {
        // A machine without lsof (the Checks runner on the VPS): the service says so plainly. The Workspace image
        // must have it (M4).
        assert.equal(res.status, 500);
        assert.match(
          ((await res.json()) as WorkspaceErrorBody).error.message,
          /lsof is not installed/,
        );
        return;
      }
      assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
      const { ports } = (await res.json()) as WorkspacePorts;
      const mine = ports.find((p) => p.pid === process.pid);
      assert.ok(mine?.ports.includes(port), JSON.stringify(ports));
    } finally {
      listener.close();
    }
  });

  it('says plainly when a tool is missing', async () => {
    const saved = process.env.PATH;
    process.env.PATH = '/nonexistent';
    try {
      const res = await ws.call('/v1/processes');
      assert.equal(res.status, 500);
      const body = (await res.json()) as WorkspaceErrorBody;
      assert.equal(body.error.kind, 'failed');
      assert.match(body.error.message, /ps is not installed/);
    } finally {
      process.env.PATH = saved;
    }
  });
});
