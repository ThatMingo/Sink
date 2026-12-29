# How GitHub builds Sink for the VPS: findings and the planned speed-up

**Update 2026-12-29: GitHub's own machines again, both native.** With the public repository, GitHub's ARM machines are free, so each half is built on its own kind of machine (`docs/CI-RUNNER.md`). Everything below is history. The emulator problem and the speed-up only matter again if a machine of one kind is missing.

Written 2026-12-07, after the first switch-over to images built by GitHub (audit batch A, PR #60) and the fix that followed.

**Update 2026-12-09: builds moved to the owner's VPS.** GitHub's machines ran out of free minutes on the private repository, so both workflows now run on a self-hosted runner on the VPS (`docs/CI-RUNNER.md`). The VPS is ARM, so it builds arm64 natively, with no emulator, and only arm64 is built (owner's choice). The slow-emulator problem and the speed-up below only matter again if builds go back to GitHub's Intel/AMD machines. When Sink goes public, use GitHub's ARM machines (`ubuntu-26.04-arm`, free for public repositories; the 24.04 ones have a Docker too old for Sink, looked up on 2026-12-25) and the build stays native. The rest of this page is the history up to 2026-12-09.

**Update 2026-12-18: Intel/AMD is back, natively.** A second own runner (Intel/AMD) builds and checks the amd64 half while the VPS builds the arm64 half; after both pass, a last job publishes them under one name (`latest`, `sha-<commit>`). No emulator anywhere. See `docs/CI-RUNNER.md`.

## The hardware (read this before touching the Dockerfile or the image workflow)

- **VPS:** ARM processor (**arm64**), Debian, Dockhand, 24 GB RAM. Sink runs there from `compose.playground.yaml`.
- **Owner's Mac:** an Apple computer, also ARM (arm64).
- **Others who run Sink:** also on Macs with ARM (arm64).
- **GitHub's build machines** (the free ones, `ubuntu-latest`): Intel/AMD (**amd64**). Native ARM machines (`ubuntu-24.04-arm`) were **not available** to this private repository on 2026-12-07 (see below).

So every image Sink publishes must contain an **arm64** version. An amd64 version is kept as well (GitHub's own checks run it).

## What happened on 2026-12-07

1. PR #60 moved image builds from the VPS to GitHub. Before, Dockhand's "Sync to git" downloaded the code and the VPS built Sink itself (natively on ARM).
2. First "Sync to git" after merging: **`denied`** from `ghcr.io`. Cause: the classic GitHub token in Dockhand → Settings → Registries had no box ticked. It needs **read:packages** (only that). Dockhand's Git setup (Settings → Git) is a separate login and doesn't cover downloading images.
3. Second try: **`no matching manifest for linux/arm64`**. Cause: GitHub built the images only for amd64. Neither PR #60's own checks nor its review caught it, because GitHub's machine is amd64 and the image ran fine there.
4. Fix (branch `claude/keen-hawking-nduxmx`): `.github/workflows/image.yml` builds both images for `linux/amd64,linux/arm64`. arm64 is built on the amd64 machine through an emulator (QEMU, set up with `tonistiigi/binfmt`). The two-processor build also runs on every pull request (built, not published), and `server/test/deploy-files.test.ts` fails if arm64 is dropped.
5. First try of the fix: **"No space left on device"** on GitHub's machine (the stack check plus the two-processor build on one machine). Fix: the two-processor build runs in its own job (`publish`, after the check) on a fresh machine, after removing preinstalled tools Sink doesn't use.
6. Check for native ARM machines: a one-step job on `ubuntu-24.04-arm` ended in **"startup failure"** with no job started, so most likely not offered for private repositories on the owner's current GitHub plan. Not proven; GitHub gave no reason.

## Measured times (GitHub, 2026-12-07)

| Run | Check job | Two-processor build | Total |
|---|---|---|---|
| First build, nothing cached | 2.5 min | 18 min | about 20 min |
| Normal update (one line of server code changed) | 6 min | 15 min | about 21 min, plus about 5 min waiting for a free GitHub machine |

Almost all the time is **Sink's own build (`npm run build`: TypeScript and Vite) running under the ARM emulator**. The cached layers (system packages, `npm ci`) were reused but were never the slow part. A code change always reruns `npm run build`, so caching can't help there.

Only the merge pays this wait. After the image is published, every download (the VPS, someone else's Mac, any redeploy) is quick and builds nothing.

## The planned speed-up (not built yet)

Goal: normal updates in about 8–12 minutes (an estimate; measure it).

Idea: Sink's built code (`server/dist`, `web/dist`, `shared/dist`) is plain JavaScript, the same for amd64 and arm64. Only the installed packages differ, because some contain compiled parts per processor (found on 2026-12-07: `@napi-rs/canvas`, `@rollup/rollup-*`, `@earendil-works/pi-tui` prebuilds). So:

1. **Builder stage on the fast machine:** `FROM --platform=$BUILDPLATFORM node:24-trixie-slim AS builder`: `npm ci`, `npm run build`. Runs once, natively, at full speed.
2. **Packages stage per processor:** `FROM node:24-trixie-slim AS deps` (target platform): copy only the `package.json` files and `package-lock.json`, `npm ci --omit=dev`. Runs under the emulator for arm64, but its layer is cached and reruns only when the package list changes.
3. **Runtime stage:** `node_modules` from `deps`, the `dist` folders from `builder`. Keep everything else: `/app` owned by root and not writable by group/others (`chmod -R go-w`), the entrypoint, the system packages.

Check before merging:
- GitHub's **Docker image** check is green (the stack check runs the amd64 image).
- The arm64 image works: Terminal, Pi, Run/Test, Preview (the parts with compiled packages). Best on the owner's Mac (`docker build --platform linux/arm64`, then the stack as in `docs/DEPLOY.md` "Running the images on your Mac"), or on the VPS after merging, with the previous image tag (`SINK_IMAGE=ghcr.io/thatmingo/sink:sha-<commit>`) ready as a way back.
- Time a normal update the same way as above (a one-line comment change, then take it out again).

Other options, not chosen:
- **Native ARM GitHub machines:** fastest, but not available on the current plan (see above). If the plan changes, run the `publish` job's arm64 half on `ubuntu-24.04-arm` and join both halves into one image.
- **Building on the VPS again** (a switch in `compose.playground.yaml`): offered, owner declined on 2026-12-07. Every machine that runs Sink would then build it itself, and the VPS's CPU and memory would go to building next to LiteLLM.

## Running Sink on someone else's Mac

- The images are private while the repository is. A tester needs read access to the repository and their own classic token with **read:packages** (better than sharing the owner's: it can be taken away on its own).
- Then they download the finished arm64 image; their Mac builds nothing.
- Without registry access they can build locally from the code (`docs/DEPLOY.md`, "Running the images on your Mac"); slower the first time.
