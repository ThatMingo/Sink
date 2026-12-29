# How to repeat the wall check of 2026-12-26

These files are proof only. They are not part of `npm test`, because some of the tests fail on purpose until their findings are fixed.
Every name, key and password in them is made up.

**The tests.** Copy `wall-probe.test.ts`, `wall-setup.test.ts` and `wall-hostile.test.ts` to `server/test/`, then:

```sh
npm install && npm run build
node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/wall-*.test.ts
```

Remove the copies afterwards. P1, P2, P3, P6 (wall-probe) and B5 (wall-setup) fail on commit 767410a. The others pass. P1 and P2 pass since finding 1 is fixed, and `server/test/agent-git.test.ts` now covers them in `npm test`. The
times in `wall-hostile` are only printed.

**The real two boxes.** `p.sh` starts one test Sink with other settings and asks from inside the agents' box what can be reached.
It expects the images `sink-check:local` and `sink-workspace-check:local`, its folder at `/tmp/wall/run`, and the folder of the code in `SRC`.
`203.0.113.7` was given to the test computer itself, with a small web server on port 80, to stand for a server's public address.
`over.yaml` turns off the control-group check, which that computer could not do. `extra.yaml` and `noint2.yaml` are the two wrong setups.
`hdr.sh` sends the faked headers through Caddy (`Caddyfile`). `files.mjs` and `fifo.mjs` ask a running test Sink for odd files.
