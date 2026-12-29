import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createSinkServer } from '../src/app.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

// SINK-WEB.md "Files Panel": Projects and Storage through the File Explorer routes; Sink's private files never.
async function withSink(
  run: (ctx: {
    base: string;
    headers: Record<string, string>;
    root: string;
    dataDir: string;
    projectsDir: string;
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
    await run({
      base,
      headers: { Cookie: cookie, Origin: base },
      root: path.dirname(ws.config.dataDir),
      dataDir: ws.config.dataDir,
      projectsDir: ws.config.projectsDir,
    });
  } finally {
    await sink.close();
    ws.cleanup();
  }
}

const S = encodeURIComponent('files:storage');
const P = encodeURIComponent('files:projects');

describe('Files Panel', () => {
  it('lists Storage without Sink’s data folder or sign-in folders, with dates and where links lead', () =>
    withSink(async ({ base, headers, root, projectsDir }) => {
      fs.mkdirSync(path.join(root, 'home', '.ssh'), { recursive: true });
      fs.writeFileSync(path.join(root, 'home', '.ssh', 'id_ed25519'), 'secret');
      fs.writeFileSync(path.join(root, 'home', 'notes.txt'), 'hello');
      fs.mkdirSync(path.join(projectsDir, 'demo'));
      fs.symlinkSync(projectsDir, path.join(root, 'home', 'projects'));
      fs.symlinkSync('/etc', path.join(root, 'home', 'etc-link'));

      const places = (await (await fetch(`${base}/api/files/places`, { headers })).json()) as {
        places: Array<{ id: string }>;
      };
      assert.deepEqual(
        places.places.map((p) => p.id),
        ['projects', 'storage', 'home', 'harnesses'],
      );

      const top = (await (
        await fetch(`${base}/api/projects/${S}/fs/tree?path=`, { headers })
      ).json()) as { entries: Array<{ name: string }> };
      const names = top.entries.map((e) => e.name);
      assert.ok(!names.includes('data'), `data folder is hidden: ${names}`);
      assert.ok(names.includes('home') && names.includes('projects'));

      const home = (await (
        await fetch(`${base}/api/projects/${S}/fs/tree?path=home&showHidden=true`, { headers })
      ).json()) as {
        entries: Array<{ name: string; mtimeMs?: number; link?: unknown }>;
      };
      const byName = Object.fromEntries(home.entries.map((e) => [e.name, e]));
      assert.ok(!byName['.ssh'], 'sign-in folders are hidden even with hidden files shown');
      assert.equal(typeof byName['notes.txt']!.mtimeMs, 'number');
      assert.deepEqual(byName['projects']!.link, { root: 'projects', path: '' });
      assert.equal(byName['etc-link']!.link, 'outside');

      const inProjects = (await (
        await fetch(`${base}/api/projects/${P}/fs/tree?path=`, { headers })
      ).json()) as { entries: Array<{ name: string }> };
      assert.deepEqual(
        inProjects.entries.map((e) => e.name),
        ['demo'],
      );
    }));

  it('refuses to read, change or upload to private files, and leaves them out of a zip', () =>
    withSink(async ({ base, headers, root, dataDir }) => {
      fs.writeFileSync(path.join(dataDir, 'settings.json'), '{"secret":1}');
      fs.mkdirSync(path.join(root, 'home', '.ssh'), { recursive: true });
      fs.writeFileSync(path.join(root, 'home', '.ssh', 'key'), 'k');
      fs.writeFileSync(path.join(root, 'home', 'a.txt'), 'A');
      const json = { ...headers, 'Content-Type': 'application/json' };
      const statusOf = async (p: Promise<Response>) => (await p).status;

      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/raw?path=data/settings.json`, { headers }),
        ),
        403,
      );
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/download?path=home/.ssh/key`, { headers }),
        ),
        403,
      );
      assert.equal(
        await statusOf(fetch(`${base}/api/projects/${S}/fs/tree?path=data`, { headers })),
        403,
      );
      // A selection zip that names a private file is refused.
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/zip?path=&paths=home&paths=home/.ssh/key`, {
            headers,
          }),
        ),
        403,
      );
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/delete`, {
            method: 'POST',
            headers: json,
            body: JSON.stringify({ paths: ['data'] }),
          }),
        ),
        403,
      );
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/rename`, {
            method: 'POST',
            headers: json,
            body: JSON.stringify({ path: 'home/a.txt', newName: '.netrc' }),
          }),
        ),
        403,
      );
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/move`, {
            method: 'POST',
            headers: json,
            body: JSON.stringify({ paths: ['home/a.txt'], targetDir: 'data' }),
          }),
        ),
        403,
      );
      const form = new FormData();
      form.append('targetDir', 'home/.ssh');
      form.append('relPaths', JSON.stringify(['authorized_keys']));
      form.append('files', new Blob(['x']), 'authorized_keys');
      assert.equal(
        await statusOf(
          fetch(`${base}/api/projects/${S}/fs/upload`, { method: 'POST', headers, body: form }),
        ),
        403,
      );
      assert.ok(!fs.existsSync(path.join(root, 'home', '.ssh', 'authorized_keys')));
      assert.ok(fs.existsSync(path.join(dataDir, 'settings.json')), 'nothing private was deleted');

      const found = (await (
        await fetch(`${base}/api/projects/${S}/fs/find?q=settings&showHidden=true`, { headers })
      ).json()) as { paths: string[] };
      assert.deepEqual(found.paths, [], 'find never names private files');
      const foundKey = (await (
        await fetch(`${base}/api/projects/${S}/fs/find?q=key&showHidden=true`, { headers })
      ).json()) as { paths: string[] };
      assert.ok(!foundKey.paths.some((p) => p.includes('.ssh')), foundKey.paths.join(','));

      // A normal change in Storage works.
      const ok = await fetch(`${base}/api/projects/${S}/fs/create`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ parentPath: 'home', name: 'new', kind: 'folder' }),
      });
      assert.ok(ok.status < 300, String(ok.status));
      assert.ok(fs.statSync(path.join(root, 'home', 'new')).isDirectory());

      // The whole of Storage as a zip: the data folder and .ssh are not in it.
      const zip = Buffer.from(
        await (await fetch(`${base}/api/projects/${S}/fs/zip?path=`, { headers })).arrayBuffer(),
      );
      const text = zip.toString('latin1');
      assert.ok(text.includes('home/a.txt'), 'zip has normal files');
      assert.ok(!text.includes('settings.json'), 'zip leaves out the data folder');
      assert.ok(!text.includes('.ssh/key'), 'zip leaves out sign-in folders');
    }));

  it('shows a PDF or picture in its own sealed box, never as Sink’s own page (audit finding 16)', () =>
    withSink(async ({ base, headers, root }) => {
      fs.mkdirSync(path.join(root, 'home'), { recursive: true });
      fs.writeFileSync(path.join(root, 'home', 'doc.pdf'), '%PDF-1.4 /JS (app.alert(1))');
      fs.writeFileSync(path.join(root, 'home', 'pic.png'), 'png');
      for (const file of ['doc.pdf', 'pic.png']) {
        const res = await fetch(`${base}/api/projects/${S}/fs/raw?path=home/${file}`, { headers });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-security-policy'), 'sandbox', file);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      }
      const pdf = await fetch(`${base}/api/projects/${S}/fs/raw?path=home/doc.pdf`, { headers });
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    }));

  it('sends a file as a file server does: parts, HEAD, sizes, dates; never a folder or a link out', () =>
    withSink(async ({ base, headers, root }) => {
      const home = path.join(root, 'home');
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(path.join(home, 'abc.txt'), '0123456789');
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-outside-'));
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(home, 'leak.txt'));
      fs.mkdirSync(path.join(home, 'dir'));
      for (const route of ['download', 'raw']) {
        const url = (rel: string) => `${base}/api/projects/${S}/fs/${route}?path=home/${rel}`;
        const whole = await fetch(url('abc.txt'), { headers });
        assert.equal(whole.status, 200, route);
        assert.equal(await whole.text(), '0123456789');
        assert.equal(whole.headers.get('content-length'), '10');
        assert.equal(whole.headers.get('accept-ranges'), 'bytes');
        assert.ok(whole.headers.get('last-modified'));
        const part = await fetch(url('abc.txt'), { headers: { ...headers, Range: 'bytes=2-4' } });
        assert.equal(part.status, 206);
        assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
        assert.equal(await part.text(), '234');
        const open = await fetch(url('abc.txt'), { headers: { ...headers, Range: 'bytes=7-' } });
        assert.equal(await open.text(), '789');
        const last = await fetch(url('abc.txt'), { headers: { ...headers, Range: 'bytes=-3' } });
        assert.equal(last.status, 206);
        assert.equal(last.headers.get('content-range'), 'bytes 7-9/10');
        assert.equal(await last.text(), '789');
        const past = await fetch(url('abc.txt'), { headers: { ...headers, Range: 'bytes=20-' } });
        assert.equal(past.status, 416);
        assert.equal(past.headers.get('content-range'), 'bytes */10');
        const head = await fetch(url('abc.txt'), { method: 'HEAD', headers });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get('content-length'), '10');
        assert.equal(await head.text(), '');
        assert.equal((await fetch(url('leak.txt'), { headers })).status, 403, `${route}: link out`);
        assert.equal((await fetch(url('dir'), { headers })).status, 400, `${route}: folder`);
        assert.equal((await fetch(url('nope.txt'), { headers })).status, 404, `${route}: missing`);
      }
      const dl = await fetch(`${base}/api/projects/${S}/fs/download?path=home/abc.txt`, {
        headers,
      });
      assert.match(dl.headers.get('content-disposition') ?? '', /^attachment; filename="abc.txt"/);
      assert.match(dl.headers.get('content-type') ?? '', /^text\/plain/);
      fs.rmSync(outside, { recursive: true, force: true });
    }));

  it('hides the other common sign-in places too, but not the rest of .config (audit finding 12)', () =>
    withSink(async ({ base, headers, root }) => {
      const home = path.join(root, 'home');
      const put = (rel: string) => {
        fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
        fs.writeFileSync(path.join(home, rel), 'token');
      };
      for (const rel of [
        '.config/gh/hosts.yml',
        '.config/gcloud/credentials.db',
        '.config/ghost/ok.txt',
        '.config/app/settings.json',
        '.kube/config',
        '.pypirc',
        '.bash_history',
        'tools/cargo/credentials.toml',
        'notes.txt',
      ])
        put(rel);
      const list = async (p: string) =>
        (
          (await (
            await fetch(
              `${base}/api/projects/${S}/fs/tree?path=${encodeURIComponent(p)}&showHidden=true`,
              { headers },
            )
          ).json()) as { entries: Array<{ name: string }> }
        ).entries
          .map((e) => e.name)
          .sort();
      assert.deepEqual(await list('home/.config'), ['app', 'ghost']);
      const inHome = await list('home');
      for (const hidden of ['.kube', '.pypirc', '.bash_history'])
        assert.ok(!inHome.includes(hidden), `${hidden} is hidden: ${inHome}`);
      assert.ok(inHome.includes('.config') && inHome.includes('notes.txt'));
      assert.deepEqual(await list('home/tools/cargo'), []);
      for (const rel of [
        '.config/gh/hosts.yml',
        '.config/gcloud/credentials.db',
        '.kube/config',
        '.pypirc',
        '.bash_history',
        'tools/cargo/credentials.toml',
      ]) {
        const res = await fetch(
          `${base}/api/projects/${S}/fs/raw?path=${encodeURIComponent(`home/${rel}`)}`,
          { headers },
        );
        assert.equal(res.status, 403, rel);
      }
      const ok = await fetch(
        `${base}/api/projects/${S}/fs/raw?path=${encodeURIComponent('home/.config/ghost/ok.txt')}`,
        { headers },
      );
      assert.equal(ok.status, 200);
      // Search doesn't name them either.
      const found = (await (
        await fetch(`${base}/api/projects/${S}/fs/find?q=hosts&showHidden=true`, { headers })
      ).json()) as { paths?: string[] };
      assert.ok(!(found.paths ?? []).some((p) => p.includes('.config/gh/')), JSON.stringify(found));
    }));

  it('only knows the two roots', () =>
    withSink(async ({ base, headers }) => {
      const res = await fetch(
        `${base}/api/projects/${encodeURIComponent('files:etc')}/fs/tree?path=`,
        { headers },
      );
      assert.equal(res.status, 404);
      const up = await fetch(`${base}/api/projects/${S}/fs/tree?path=..`, { headers });
      assert.ok(up.status >= 400);
    }));
});
