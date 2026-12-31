import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createSinkServer } from '../src/app.js';
import { ChatImports } from '../src/chat-imports.js';
import { createUploadManager } from '../src/uploads.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const metadata = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => `${k} ${b64(v)}`)
    .join(',');

async function withSink(
  run: (ctx: {
    base: string;
    headers: Record<string, string>;
    project: { id: string; path: string };
    storage: string;
  }) => Promise<void>,
) {
  const ws = createTestWorkspace();
  const sink = createSinkServer({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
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
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    // Changes must come from Sink's own page.
    const headers = { Cookie: cookie, Origin: base };
    const created = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'new', name: 'uploads' }),
    });
    const project = ((await created.json()) as { project: { id: string; path: string } }).project;
    await run({ base, headers, project, storage: ws.rootDir });
  } finally {
    await sink.close();
    ws.cleanup();
  }
}

async function createUpload(
  base: string,
  headers: Record<string, string>,
  size: number,
  meta: Record<string, string>,
) {
  const res = await fetch(`${base}/api/uploads`, {
    method: 'POST',
    headers: {
      ...headers,
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(size),
      'Upload-Metadata': metadata(meta),
    },
  });
  return res;
}

async function patch(url: string, headers: Record<string, string>, offset: number, body: Buffer) {
  return fetch(url, {
    method: 'PATCH',
    headers: {
      ...headers,
      'Tus-Resumable': '1.0.0',
      'Upload-Offset': String(offset),
      'Content-Type': 'application/offset+octet-stream',
    },
    body,
  });
}

describe('Transfers: resumable uploads (tus)', () => {
  it('uploads in pieces, resumes from the offset the server has, and places the file in the project', () =>
    withSink(async ({ base, headers, project }) => {
      const data = Buffer.alloc(3 * 1024 * 1024, 7);
      const created = await createUpload(base, headers, data.length, {
        projectId: project.id,
        targetDir: '',
        relativePath: 'big.bin',
        batchId: 'batch-aaaaaaaa',
      });
      assert.equal(created.status, 201, await created.clone().text());
      const location = created.headers.get('location')!;
      assert.match(location, /^\/api\/uploads\/[^/]+$/);
      const url = `${base}${location}`;

      const first = await patch(url, headers, 0, data.subarray(0, 1024 * 1024));
      assert.equal(first.status, 204);
      // A "dropped connection": ask the server where it got to, then carry on from there.
      const head = await fetch(url, {
        method: 'HEAD',
        headers: { ...headers, 'Tus-Resumable': '1.0.0' },
      });
      assert.equal(head.headers.get('upload-offset'), String(1024 * 1024));
      assert.ok(
        !fs.existsSync(path.join(project.path, 'big.bin')),
        'nothing lands in the project before the file is whole',
      );
      const rest = await patch(url, headers, 1024 * 1024, data.subarray(1024 * 1024));
      assert.equal(rest.status, 204, await rest.clone().text());
      const placed = fs.readFileSync(path.join(project.path, 'big.bin'));
      assert.equal(placed.length, data.length);
      assert.ok(placed.equals(data));
    }));

  it('takes an empty file, which is whole at once', () =>
    withSink(async ({ base, headers, project }) => {
      const res = await createUpload(base, headers, 0, {
        projectId: project.id,
        targetDir: '',
        relativePath: 'empty.txt',
        batchId: 'batch-eeeeeeee',
      });
      assert.equal(res.status, 201, await res.clone().text());
      assert.equal(fs.readFileSync(path.join(project.path, 'empty.txt'), 'utf8'), '');
    }));

  it('keeps a dropped folder together and never overwrites: the folder gets "copy"', () =>
    withSink(async ({ base, headers, project }) => {
      fs.mkdirSync(path.join(project.path, 'assets'));
      fs.writeFileSync(path.join(project.path, 'assets', 'old.txt'), 'keep me');
      fs.writeFileSync(path.join(project.path, 'notes.txt'), 'old notes');
      const send = async (relativePath: string, content: string) => {
        const body = Buffer.from(content);
        const c = await createUpload(base, headers, body.length, {
          projectId: project.id,
          targetDir: '',
          relativePath,
          batchId: 'batch-bbbbbbbb',
        });
        assert.equal(c.status, 201, await c.clone().text());
        const r = await patch(`${base}${c.headers.get('location')}`, headers, 0, body);
        assert.equal(r.status, 204, await r.clone().text());
      };
      await send('assets/img/a.png', 'A');
      await send('assets/b.txt', 'B');
      await send('notes.txt', 'new notes');
      const fin = await fetch(`${base}/api/upload-batches/batch-bbbbbbbb/finish`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, targetDir: '', emptyDirs: ['assets/empty'] }),
      });
      assert.equal(fin.status, 200);
      assert.equal(
        fs.readFileSync(path.join(project.path, 'assets', 'old.txt'), 'utf8'),
        'keep me',
      );
      assert.equal(
        fs.readFileSync(path.join(project.path, 'assets copy', 'img', 'a.png'), 'utf8'),
        'A',
      );
      assert.equal(fs.readFileSync(path.join(project.path, 'assets copy', 'b.txt'), 'utf8'), 'B');
      assert.ok(fs.statSync(path.join(project.path, 'assets copy', 'empty')).isDirectory());
      assert.equal(fs.readFileSync(path.join(project.path, 'notes.txt'), 'utf8'), 'old notes');
      assert.equal(fs.readFileSync(path.join(project.path, 'notes copy.txt'), 'utf8'), 'new notes');
    }));

  it('makes the empty folders of a drop on the Files Panel too, never inside a private file (audit finding 15)', () =>
    withSink(async ({ base, headers, storage }) => {
      fs.mkdirSync(path.join(storage, 'drop'));
      const finish = (batch: string, targetDir: string, emptyDirs: string[]) =>
        fetch(`${base}/api/upload-batches/${batch}/finish`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: 'files:storage', targetDir, emptyDirs }),
        });
      const ok = await finish('batch-dddddddd', 'drop', ['folder/empty', 'other']);
      assert.equal(ok.status, 200, await ok.clone().text());
      assert.ok(fs.statSync(path.join(storage, 'drop', 'folder', 'empty')).isDirectory());
      assert.ok(fs.statSync(path.join(storage, 'drop', 'other')).isDirectory());
      // Sink's own data folder, and a sign-in folder anywhere in Storage, are refused.
      const intoData = await finish('batch-eeeeeeee', 'data', ['sneaky']);
      assert.equal(intoData.status, 403);
      assert.equal(fs.existsSync(path.join(storage, 'data', 'sneaky')), false);
      const sshDir = await finish('batch-ffffffff', 'drop', ['.ssh']);
      assert.equal(sshDir.status, 403);
      assert.equal(fs.existsSync(path.join(storage, 'drop', '.ssh')), false);
      const noRoot = await finish('batch-gggggggg', '', ['x']);
      assert.equal(noRoot.status, 200);
      const unknown = await fetch(`${base}/api/upload-batches/batch-hhhhhhhh/finish`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'files:nope', targetDir: '', emptyDirs: ['x'] }),
      });
      assert.equal(unknown.status, 404);
    }));

  it('places a bundle of small files with the rest of its drop, and a bundle sent twice only once', () =>
    withSink(async ({ base, headers, project }) => {
      fs.mkdirSync(path.join(project.path, 'site'));
      fs.writeFileSync(path.join(project.path, 'site', 'old.txt'), 'keep me');
      const bundle = async (bundleId: string, files: Array<[string, string]>) => {
        const form = new FormData();
        form.append('targetDir', '');
        form.append('batchId', 'batch-dddddddd');
        form.append('bundleId', bundleId);
        form.append('relPaths', JSON.stringify(files.map(([p]) => p)));
        for (const [p, text] of files) form.append('files', new Blob([text]), p.split('/').pop()!);
        return fetch(`${base}/api/projects/${project.id}/fs/upload`, {
          method: 'POST',
          headers,
          body: form,
        });
      };
      // A big file of the same drop goes through tus first: the bundle's files must join its folder.
      const big = Buffer.from('BIG');
      const c = await createUpload(base, headers, big.length, {
        projectId: project.id,
        targetDir: '',
        relativePath: 'site/big.bin',
        batchId: 'batch-dddddddd',
      });
      assert.equal(
        (await patch(`${base}${c.headers.get('location')}`, headers, 0, big)).status,
        204,
      );
      const first = await bundle('bundle-0001', [
        ['site/a.txt', 'A'],
        ['site/css/b.css', 'B'],
      ]);
      assert.equal(first.status, 201, await first.clone().text());
      const again = await bundle('bundle-0001', [
        ['site/a.txt', 'A'],
        ['site/css/b.css', 'B'],
      ]);
      assert.equal(again.status, 201);
      assert.deepEqual(
        await again.json(),
        await first.json(),
        'a bundle sent again answers the same',
      );
      assert.equal(fs.readFileSync(path.join(project.path, 'site', 'old.txt'), 'utf8'), 'keep me');
      assert.equal(fs.readFileSync(path.join(project.path, 'site copy', 'big.bin'), 'utf8'), 'BIG');
      assert.equal(fs.readFileSync(path.join(project.path, 'site copy', 'a.txt'), 'utf8'), 'A');
      assert.equal(
        fs.readFileSync(path.join(project.path, 'site copy', 'css', 'b.css'), 'utf8'),
        'B',
      );
      assert.ok(
        !fs.existsSync(path.join(project.path, 'site copy 2')),
        'sending a bundle twice makes no second copy',
      );
      const badBatch = await (async () => {
        const form = new FormData();
        form.append('targetDir', '');
        form.append('batchId', 'BAD ID');
        form.append('bundleId', 'bundle-0002');
        form.append('relPaths', JSON.stringify(['x.txt']));
        form.append('files', new Blob(['x']), 'x.txt');
        return fetch(`${base}/api/projects/${project.id}/fs/upload`, {
          method: 'POST',
          headers,
          body: form,
        });
      })();
      assert.equal(badBatch.status, 400);
    }));

  it('refuses uploads that point outside the project or name no project', () =>
    withSink(async ({ base, headers, project }) => {
      const bad = [
        {
          projectId: project.id,
          targetDir: '../',
          relativePath: 'x.txt',
          batchId: 'batch-cccccccc',
        },
        {
          projectId: project.id,
          targetDir: '',
          relativePath: '../x.txt',
          batchId: 'batch-cccccccc',
        },
        { projectId: 'nope', targetDir: '', relativePath: 'x.txt', batchId: 'batch-cccccccc' },
        { projectId: project.id, targetDir: '', relativePath: 'x.txt', batchId: 'BAD ID' },
      ];
      for (const meta of bad) {
        const res = await createUpload(base, headers, 1, meta);
        assert.ok(
          res.status >= 400 && res.status < 500,
          `${JSON.stringify(meta)} gave ${res.status}`,
        );
      }
      // Without the sign-in, nothing.
      const anon = await createUpload(base, { Origin: base }, 1, bad[0]!);
      assert.equal(anon.status, 401);
    }));

  it('makes its folder at once and leaves nothing running in the background that could crash the server', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-uploads-'));
    const folder = path.join(dir, 'tmp', 'uploads');
    // tus's FileStore used to start an unawaited fs.mkdir when it was created, and throw from it on failure
    // (uploads.ts). Every background mkdir made while the upload manager is created is counted here.
    const background: string[] = [];
    const mkdir = fs.mkdir;
    fs.mkdir = ((target: fs.PathLike, ...rest: unknown[]) => {
      background.push(String(target));
      return (mkdir as (...args: unknown[]) => void)(target, ...rest);
    }) as typeof fs.mkdir;
    try {
      createUploadManager({
        directory: folder,
        getProject: () => null,
        onPlaced: () => {},
        chatImports: new ChatImports(path.join(folder, 'chats')),
      });
    } finally {
      fs.mkdir = mkdir;
    }
    try {
      assert.ok(fs.statSync(folder).isDirectory());
      assert.deepEqual(background, []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
