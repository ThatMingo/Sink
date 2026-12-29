# Repeatable proof — audit 2026-12-24, finding 1

Finding 1 in `../AUDIT-2026-12-24.md`: an unguarded `new URL(req.url, …)` in Sink's
pass-through HTTP handlers. Sync (Preview/dsh, `auth-proxy.ts`) → `uncaughtException` →
crash-guard shuts all of Core down. Async (model gateway) → unhandled rejection → the
request hangs and a log line is written; a walled agent needs no pass to trigger it.

Three proofs, none added to `npm test` (so `master` stays green):

## 1. `proof-url-throw.mjs` — needs nothing running

```sh
node docs/WORK/audit-2026-12-24/proof-url-throw.mjs
```

It (a) shows `new URL('//', 'http://preview')` throws; (b) builds a tiny HTTP server that
calls the handler **synchronously**, like `auth-proxy.ts`, and shows the throw reaches
`process`'s `uncaughtException` (the signal `crash-guard.ts` shuts down on); (c) shows the
same handler called as `void handler()` (async), like the model gateway, turns it into an
`unhandledRejection` with the request left hanging. Exit code 0 means every expectation
held (i.e. the bug is present as described).

## 2. `live-two-boxes.md` — against the real stack

The exact commands used for this audit: build both images from the checkout, start the
real `compose.playground.yaml` two boxes with made-up secrets, sign in, and send the
attacks. Use a throwaway stack and secrets; never the owner's server or accounts.

## 3. `e2e-preview.mjs` — the end-to-end Preview crash (needs the live stack)

Proves finding 1, instance A is triggerable by **a hostile page shown in Preview**, not
only by a raw request line. Start the hostile dev server inside the Workspace box (command
in the script header), then `node docs/WORK/audit-2026-12-24/e2e-preview.mjs`, then check
`docker inspect -f '{{.RestartCount}}' sinkaudit-sink-1` went up and the Core log shows
`Sink stopped after an unexpected error: TypeError: Invalid URL`. Observed: `RestartCount`
0 → 1, Core shut down and auto-restarted.
