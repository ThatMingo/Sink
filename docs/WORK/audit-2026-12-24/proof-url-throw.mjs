// Proof for finding 1 of docs/WORK/AUDIT-2026-12-24.md. Needs nothing running.
//
// An unguarded `new URL(req.url, <base>)` in a raw HTTP request handler, as in
// server/src/preview-proxy.ts:125 and server/src/model-gateway.ts handle(), throws on a
// request target of `//`. This script shows the primitive and the two escalation paths:
//   - called synchronously (auth-proxy.ts createServer callback) -> uncaughtException,
//     which server/src/crash-guard.ts turns into a full Core shutdown;
//   - called as `void handler()` (model gateway, async) -> unhandledRejection, request
//     left hanging; a walled agent reaches this with no pass (the throw is before the
//     pass check).
//
// Exit 0: every expectation held, i.e. the weakness is present as the report describes.
// Run: node docs/WORK/audit-2026-12-24/proof-url-throw.mjs
import http from 'node:http';
import assert from 'node:assert/strict';

let ok = true;
const check = (name, cond) => {
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}`);
  if (!cond) ok = false;
};

// (a) The primitive: the exact expression from preview-proxy.ts / model-gateway.ts.
let threw = false;
try {
  new URL('//', 'http://preview');
} catch (e) {
  threw = e instanceof TypeError;
}
check("new URL('//', 'http://preview') throws TypeError (preview-proxy.ts:125)", threw);

// The handler both proxies run, in essence: build a URL from req.url, then route.
const handler = (req) => {
  const url = new URL(req.url ?? '/', 'http://preview'); // <-- unguarded, throws on '//'
  return url.pathname;
};

// (b) Synchronous call, like auth-proxy.ts: a throw here becomes uncaughtException.
await new Promise((resolve) => {
  const onUncaught = (err) => {
    check('sync handler (auth-proxy.ts): GET // -> uncaughtException (crash-guard shuts Core down)', err instanceof TypeError);
    cleanup();
  };
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    process.off('uncaughtException', onUncaught);
    server.close();
    resolve();
  };
  process.on('uncaughtException', onUncaught);
  const server = http.createServer((req, res) => {
    handler(req); // synchronous, exactly like `opts.handle(req, res)` in createAuthProxy
    res.end('unreached');
  });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    // Raw request line with target `//` (a browser or curl --path-as-is can send this).
    const c = http.request({ host: '127.0.0.1', port, path: '//', method: 'GET' }, (r) => r.resume());
    c.on('error', () => {}); // the socket dies when the server process would crash
    c.end();
  });
  setTimeout(() => { check('sync handler threw within 2s', done); cleanup(); }, 2000).unref();
});

// (c) Async call, like model-gateway.ts `void this.handle(...)`: unhandled rejection, hang.
await new Promise((resolve) => {
  let rejected = false;
  let answered = false;
  const onRej = (reason) => { rejected = reason instanceof TypeError; };
  process.on('unhandledRejection', onRej);
  const asyncHandler = async (req) => handler(req); // throws -> rejected promise
  const server = http.createServer((req, res) => {
    void asyncHandler(req).then((p) => { answered = true; res.end(p); }); // no .catch, like the gateway
  });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    const c = http.request({ host: '127.0.0.1', port, path: '//', method: 'GET', timeout: 800 }, (r) => { answered = true; r.resume(); });
    c.on('timeout', () => c.destroy());
    c.on('error', () => {});
    c.end();
    setTimeout(() => {
      process.off('unhandledRejection', onRej);
      check('async handler (model gateway): GET // -> unhandledRejection (no crash)', rejected);
      check('async handler: request got no response (socket left hanging)', !answered);
      server.close();
      resolve();
    }, 1200).unref();
  });
});

console.log(ok ? '\nAll expectations held: finding 1 is present as described.' : '\nSome expectation did not hold.');
try {
  assert.ok(ok, 'finding 1 proof: an expectation did not hold');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
// Exit explicitly: the sync-crash probe deliberately provokes an uncaughtException, which
// can leave a listener/handle behind, so the process would otherwise not end on its own.
process.exit(0);
