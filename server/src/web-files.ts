// Sink's own web files (web/dist/assets). The build puts a fingerprint of the content in every name there, so:
//   - a browser keeps them for good and starts Sink without asking for them again;
//   - they go out compressed (the program is 3 MB, under 1 MB compressed), once per file and then from memory;
//   - a name from an older build is "not found". It used to get Sink's page instead, which no browser can run.
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import express, { type Router } from 'express';

const gzip = promisify(zlib.gzip);
const FOR_GOOD = 'public, max-age=31536000, immutable';
const COMPRESSED = /^\/[\w.-]+\.(?:js|mjs|css)$/;

export function webAssets(assetsDir: string): Router {
  const router = express.Router();
  const zipped = new Map<string, Promise<Buffer>>();

  router.use((_req, res, next) => {
    res.vary('Accept-Encoding');
    next();
  });
  router.get(COMPRESSED, (req, res, next) => {
    // Part of a file (Range) is part of the plain file.
    if (req.headers.range || !req.acceptsEncodings('gzip')) return next();
    const name = req.path.slice(1);
    let body = zipped.get(name);
    if (!body) {
      body = fs.promises.readFile(path.join(assetsDir, name)).then((plain) => gzip(plain));
      zipped.set(name, body);
      body.catch(() => zipped.delete(name));
    }
    body.then(
      (bytes) => {
        res.type(path.extname(name));
        res.set('Content-Encoding', 'gzip');
        res.set('Cache-Control', FOR_GOOD);
        res.send(bytes);
      },
      () => next(),
    );
  });
  router.use(express.static(assetsDir, { index: false, immutable: true, maxAge: '1y' }));
  router.use((_req, res) => {
    res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not found');
  });
  return router;
}
