import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import express from 'express';
import { webAssets } from '../src/web-files.js';

// Sink's own program and style files, as a phone fetches them when Sink opens from the Home Screen (issue #157).
describe("Sink's web files", () => {
  const program = `console.log(${JSON.stringify('sink '.repeat(5000))});\n`;
  let dir: string;
  let server: http.Server;

  const get = (file: string, headers: http.OutgoingHttpHeaders = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const { port } = server.address() as AddressInfo;
        http
          .get({ port, path: file, headers, agent: false }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (part: Buffer) => parts.push(part));
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(parts),
              }),
            );
          })
          .on('error', reject);
      },
    );

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-web-files-'));
    fs.writeFileSync(path.join(dir, 'index-abc.js'), program);
    fs.writeFileSync(path.join(dir, 'picture-abc.png'), Buffer.from([1, 2, 3]));
    const app = express();
    app.use('/assets', webAssets(dir));
    app.get('*', (_req, res) => res.send('<html>Sink’s page</html>'));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
  });

  after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('sends the program compressed and lets the browser keep it', async () => {
    for (let time = 0; time < 2; time += 1) {
      const res = await get('/assets/index-abc.js', { 'accept-encoding': 'gzip, br' });
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-encoding'], 'gzip');
      assert.match(res.headers['content-type'] ?? '', /javascript/);
      assert.match(res.headers['cache-control'] ?? '', /max-age=31536000, immutable/);
      assert.match(res.headers.vary ?? '', /Accept-Encoding/i);
      assert.ok(res.body.length < program.length / 4);
      assert.equal(zlib.gunzipSync(res.body).toString(), program);
    }
  });

  it('sends it plain to a browser that does not take compressed files, and in parts', async () => {
    const plain = await get('/assets/index-abc.js');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.body.toString(), program);
    const part = await get('/assets/index-abc.js', {
      'accept-encoding': 'gzip',
      range: 'bytes=0-6',
    });
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), 'console');
  });

  it('sends other files as they are', async () => {
    const res = await get('/assets/picture-abc.png', { 'accept-encoding': 'gzip' });
    assert.equal(res.headers['content-encoding'], undefined);
    assert.deepEqual([...res.body], [1, 2, 3]);
  });

  it("says a file of an older build isn't there, instead of sending Sink's page", async () => {
    for (const file of ['/assets/index-old.js', '/assets/index-old.css', '/assets/../secret.js']) {
      const res = await get(file, { 'accept-encoding': 'gzip' });
      if (file.includes('..')) assert.doesNotMatch(res.body.toString(), /secret/);
      else assert.equal(res.status, 404, file);
      if (res.status === 404) assert.equal(res.headers['cache-control'], 'no-store');
    }
  });
});
