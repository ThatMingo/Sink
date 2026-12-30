# Build and test

Which Node: 22.19 or newer; 24 is used everywhere (`.nvmrc`).

## Build and run

```sh
npm install
npm run build          # shared, server, web (the fake server serves web/dist)
npm run typecheck
npm test               # unit tests (shared, server, web/test/*.test.ts)
npm run format         # format the code (the repository's own Prettier); format:check only checks
npm run lint           # ESLint: likely bugs (after a build, so it can read shared/'s types)
```

Known old failures: 2 unit tests fail when run as root (file-permission tests). Everything else should pass.

- **One test file:** `node --import tsx --import ./server/test/workspace-for-tests.ts --test <file>`.
- **As root those 2 tests can't tell you anything,** but GitHub runs them as a normal user. When you touch them: `npm run build`, then the same command behind `runuser -u nobody -- env HOME=/tmp/x PATH=$PATH`.
- **A second copy of the code to compare with** (`git worktree`) needs its own `node_modules` whose `@sink/*` links point into that copy, or it builds with the first copy's `shared/`.

GitHub runs the same on every pull request (**Checks**), and builds the two Docker images, starts the real two boxes with them and tries to break out of the agents' box (**Docker image**, `.github/ci/two-boxes.mjs`; run it yourself when you touch `Dockerfile`, `docker/`, the compose file or the network code: `docs/DEPLOY.md`, "Running the images on your Mac"). The most important browser tests run there too (**Browser tests**). All three must be green. Every night **Newest agents** tries Sink with the newest harnesses (`server/real-agents/`) and opens an issue when one breaks Sink; after such a fix, raise that harness's `testedVersion` in `shared/src/harnesses.ts`. A merge reaches only `edge`; people get releases (`docs/RELEASES.md`: how to prepare one; only the owner presses the button). Deploying to the VPS: `docs/DEPLOY.md`; `compose.playground.yaml` is the only compose file.

**Fake Sink** (fake harnesses, fake LiteLLM, no keys or models needed):

```sh
node --import tsx server/test/fake-server.ts /tmp/sink-fake 3091
```

- Open http://127.0.0.1:3091, sign in as `admin` / `test-pass-secret-123`. All data lives in the given folder; use a fresh folder for a clean run.
- Each fake server also uses the next three ports, so space extra ones by 10 (3091, 3101, 3111).
- What a chat message makes the fake do is listed at the top of `server/test/fake-server.ts` ("approve", "bigask", "question", "fail", "usage", "compacting", "delegate"…). **Never put the word "long" in a test message unless you mean it**: it makes the turn run until stopped.

## Browser tests

Not part of `npm test`. GitHub runs the most important ones on every pull request and all of them every night, and opens an issue when some fail (`.github/workflows/browser-tests.yml`). A new `*-browser.mjs` runs at night by itself; if it needs a setting of the fake Sink, add it to `NEEDS` in `web/test/run-browser-tests.mjs`, and to `MOST_IMPORTANT` only if it covers something people do every day and takes seconds.

The easy way, after `npm run build` and with `PLAYWRIGHT_MODULE` set as below: `node web/test/run-browser-tests.mjs <name> <name>` (without `-browser.mjs`). It starts a fresh fake Sink with the right settings for each. By hand, each needs a running fake server; most read `SINK_URL` (default `http://127.0.0.1:3091`). Read the comment at the top of each file for its own needs (some want `SINK_PROJECTS_DIR`/`SINK_DATA_DIR` of the fake server, or a fresh one per run).

- Playwright: `export PLAYWRIGHT_MODULE=$(npm root -g)/playwright/index.mjs` (the `.js` entry gives an undefined `chromium`). If browser downloads are blocked, use system Chrome: `CHROME_PATH=/usr/bin/google-chrome`. Codex's phone tests use WebKit; swap in chromium with iPhone emulation if WebKit isn't available.
- `web/test/panel-matrix.mjs`: every Panel × every place × every state (about 20 min). Split it with `--only=<panelIds>` over 3 fake servers via `SINK_URL`. Known old failure: "test @ tile alone [edit]: Run tests cut off".
- `web/test/layout-browser.js`: hard-codes port 3091 and is a function `async (page) => {…}` for the Playwright CLI's `run-code`; otherwise wrap it (read the file, eval it, call it with a page).
- Other `web/test/*-browser.mjs`: one per feature or fix. Run the ones near what you touched.
- **Desktop unchanged** check for changes that shouldn't change the desktop: build `master` in a git worktree, run both on fake servers, screenshot the same screens, pixel-diff.
- **Phone** check: Chrome iPhone emulation (SE, 15, Pro Max), light and dark.

## Checks before handing over

- **The screen changed:** a real browser click-through of what changed, with screenshots.
- **The layout or a Panel changed:** the Panel matrix, and repeat cycles: enter/exit/re-enter Edit Layout, Save, reload, Reset. Sizes and positions must stay the same, not only "nothing cut off".
- **Files Prettier skips** (Markdown, YAML, `Sink-design/`, `docs/`, listed in `.prettierignore`) follow `.editorconfig`: 2 spaces, LF line endings.

## Pull requests that wait for each other

Merge `master` into the waiting one, not the other pull request's branch. GitHub's merge can differ from the one on your computer when two branches have more than one common starting point. To test an order, make the merges one by one and check each with `git merge-tree --write-tree --merge-base=<base> <master> <branch>` for every base that `git merge-base --all` lists.
