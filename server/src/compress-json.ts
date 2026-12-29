// Sink's answers go out compressed. A chat's text shrinks to about a quarter, which is most of the wait on a slow or
// far connection. Files, downloads and live connections are not touched.
import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

/** Below this it saves nothing that can be noticed. */
const WORTH_IT = 2048;
/** Nearly as small as the slowest level, at half its time. */
const LEVEL = 4;

export function compressJson(req: Request, res: Response, next: NextFunction): void {
  const sendJson = res.json.bind(res);
  res.json = (body: unknown) => {
    const text = JSON.stringify(body) as string | undefined;
    if (text === undefined) return sendJson(body);
    res.vary('Accept-Encoding');
    if (!res.get('Content-Type')) res.type('json');
    if (text.length < WORTH_IT || !req.acceptsEncodings('gzip')) return res.send(text);
    // Off the main thread: a big chat takes a moment, and other chats go on meanwhile.
    zlib.gzip(text, { level: LEVEL, chunkSize: 256 * 1024 }, (err, zipped) => {
      if (res.headersSent || res.destroyed) return;
      if (err) {
        res.send(text);
        return;
      }
      res.set('Content-Encoding', 'gzip');
      res.send(zipped);
    });
    return res;
  };
  next();
}
