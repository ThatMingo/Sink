# Sink: start here (for AI agents)

Sink is a web app for running coding agents ("harnesses": Claude Code, Codex, Pi, dsh, ACP agents) through one interface, with a Dockview layout, Modules (File Explorer, Code Editor, Git, Terminal, Run, Test, Preview, Server Stats…) and a phone layout. It runs on the owner's Mac for testing and on a VPS in Docker. Both have **ARM (arm64)** processors, others have Intel/AMD, so the images are built for both, each on its own kind of GitHub machine (`docs/CI-RUNNER.md`). Node 22.19+ (24 is the version used everywhere, see `.nvmrc`), TypeScript, npm workspaces: `shared/`, `server/`, `web/` (React + Vite), `workspace/` (the workspace service of the new design: Sink starts it and moves to it step by step, plan M2).

`CLAUDE.md` only imports this file, so Claude Code and Codex read the same rules. Edit this file, not that one.

## Priority rules (read before you change anything)

Local models are a core feature. Preserve their functionality, including model discovery, thinking controls, context and output limits, compaction, tools, subagents, streaming, model switching and operation without cloud accounts or subscriptions. Removing or reducing existing functionality requires explicit owner approval.

Preserve existing functionality during migrations and refactoring. Changing how something works internally must preserve what the user can do. Do not remove unrelated functionality as part of another task.

Protect test coverage. Never delete, skip or weaken a test to make a change pass. Tests may be replaced when equivalent or stronger coverage is provided. Any actual reduction in coverage requires explicit owner approval.

Every pull request must disclose:

- Changes affecting local models, if any.
- Existing functionality removed or reduced, if any.
- Tests removed or weakened, why, and what replaces their coverage, if anything.

## Owner rules (2026-12-21)

- **All project knowledge lives in the repo docs**, never in private notes or an agent's memory. Rules, decisions, plans and progress go into `SINK-STATUS.md`, `DECISIONS.md`, `docs/NEW DOCS/` or `docs/WORK/`. Other Claude, GPT and Gemini sessions work on Sink and must be able to read everything.
- **A question from the owner is a question, not an instruction.** "Why X and not Y?" gets an answer. Change nothing unless the owner then clearly asks for the change.
- **Push back whenever you see a reason, but openly, in the chat with the owner** (owner, 2026-12-27: "you are always free to push back. But only here where we can openly discuss it. Please do not discuss one with me then do other"). What was agreed there is what gets built. If the work shows that something agreed doesn't fit, stop and ask first; never build something else and tell it afterwards.
- **The owner's words are goals, not absolute laws.** When two of the owner's goals clash, stop and say plainly what each choice costs, and let the owner choose.
- **Search online before you plan or build on an outside tool** (owner, 2026-12-22). Before planning or building anything that depends on a harness, a server program, a library or another outside tool, look up what its newest version can do: official docs, changelog, newest release. Never rely on memory or on an older plan in this repo. Write down what you checked, with the version and the date. Reason: nothing should be built in vain (a plan said Pi has no MCP, months after Pi got it).
- **Prompts for GPT or Codex are whole and start with the Terminal commands** (owner, 2026-12-24). The commands come first, in the same message, and are for the Sink folder the owner already uses with Codex: the owner opens Terminal in that folder by right click, so never make a new clone and never write a path to it. They check the branch (`git status`), fetch, and switch to a new branch at the right commit. Never an addition to an earlier prompt.
- **Sink routes requests but does not change their content.** Sink decides where a request goes (which Provider, which model, which key). It passes what is in the request through unchanged: thinking, effort, tools, images and the rest. Changing request content needs the owner's approval first.

## The owner

The owner is not a programmer. Talk in plain words, short sentences, no jargon or code in explanations. Use the names from `docs/NEW DOCS/TERMS.md` (Panel, Tile, Container, Spacer, Module, Edit Layout…), never code names. Give one clear recommendation instead of a list of options. Say what you tested and what you didn't.

## Read first, in this order

1. `SINK-STATUS.md`: where things stand, the plan, the "Parked for later" list. Read it before anything else.
2. `docs/NEW DOCS/`: **the spec. It wins over everything else**, including code, tests, other docs and design files. `FEATURES.md` is the checklist of every feature. `TERMS.md` is the vocabulary.
3. `SINK-WEB.md`: only what changes because Sink is a web app on a VPS. The docs win where it disagrees.
4. `DECISIONS.md`: why things were built the way they are. Decisions there are not automatically approved by the owner.
5. `PHONE-PLAN.md`: phone scope and steps (only if you touch anything phone-related).
6. `LAYOUT-DOCKVIEW.md`: how LAYOUT.md maps onto Dockview (only for layout work).

`Sink-design/` shows the look only. Its lists and sample data are examples, never the spec. `docs/WORK/` holds plans, reviews and working notes: useful leads, not facts.

## Rules

- **No new packages** (npm or system) without the owner's OK. Ask first, name the package and its license, and say why existing code can't do it.
- **Every change updates `SINK-STATUS.md`** in the same branch (what changed, tests, anything parked goes on the "Parked for later" list), plus `DECISIONS.md` when you made a choice, plus the doc in `docs/NEW DOCS/` if the owner changed a rule.
- **A change to what users see changes its help page too** (`docs/help/`, owner, 2026-12-24): people and their agents read those pages. Short plain sentences, only what really is on screen.
- **A pull request that people using Sink would notice adds its note for the next version:** a small file of its own in `changes/` (`changes/README.md` says how), never a line in `CHANGELOG.md` itself.
- **Branch + pull request into `master`**, one area per branch, small PRs. Never push to `master` directly. Never commit secrets, real keys, home network addresses or personal paths.
- **A pull request that waits for others: merge `master` into it, not the other pull requests' branches, or at least try the merge the way GitHub does.** On 2026-12-23 #318 already contained #316 and #317. Git on a computer merged it cleanly, but GitHub showed a conflict once both were in `master`: the two then had two common starting points (`git merge-base --all`), and GitHub's result matched a merge from only one of them. To test an order, make the merges one by one and check each with `git merge-tree --write-tree --merge-base=<base> <master> <branch>` for every base that `git merge-base --all` lists.
- **Before you change anything, check the branch.** Run `git status`. If you are on `master`, first run `git switch master`, `git pull`, then `git switch -c <new-branch-name>`, and work there. This holds for every agent, Codex on the owner's Mac too. Never commit on `master`, even "just for a moment".
- **Format only with the repository's own Prettier**: `npm run format` before you commit, `npm run format:check` to check. GitHub runs the check on every pull request and fails when a file isn't formatted. Never `npx prettier` or a global Prettier, and never an editor's own formatter with its default settings: they use other rules (double quotes and so on) and once reformatted thousands of lines. The settings are in `.prettierrc.json`; `.prettierignore` lists what stays as written (Markdown, YAML, `Sink-design/`, `docs/`). Don't change either without the owner's OK. Follow `.editorconfig` (2 spaces, LF line endings) in files Prettier skips.
- **ESLint must pass** (`npm run lint`; GitHub runs it too). Fix what it finds. Turn a rule off for one line only when the code is right as it is, with the reason on that line (`// eslint-disable-next-line <rule> -- why`). Rules live in `eslint.config.js`; change them only with the owner's OK.
- **The repository is public since the move of 2026-12-29** (`docs/WORK/PUBLIC-MOVE.md`). Everything in a commit, a branch, a pull request or an issue can be read by everyone, at once and for ever: no home addresses, names of private machines, personal paths, or details about the owner's life. Its history starts with one commit. **Never push a branch from a copy made before the move:** it would bring the private history with it. `git merge-base HEAD origin/master` must print a commit; if it prints nothing, make a fresh clone. Old pull request numbers and commit names in the notes belong to the private archive.
- **The checks run only on GitHub's own machines** (`docs/CI-RUNNER.md`, "Safety"). Never connect someone's own computer, and never use `pull_request_target`.
- **Fill in the pull request form** (`.github/pull_request_template.md`) when you open a pull request: what changed, why, what you tested, what you didn't.
- **Work in your own clone.** Never edit the owner's Mac project folder directly.
- **Sink never writes into a file the owner edits** (a harness's own settings file, such as Pi's `models.json`). It puts a file of its own in its own folder next to the harnesses' folders (`getSinkGeneratedDir`) and points the harness at it (a flag, an add-on, an environment variable). No exceptions: Pi's rules file is the owner's (Sink only makes it, set to Ask, when there is none, and saves it only on the owner's Save in Settings). For any change that removes something, ask: can Sink ever remove something it didn't write? Sink owns only what it can prove it made (its own place, `server/src/agents/sink-place.ts`), never what merely looks like Sink's: no fingerprints, no name patterns. Sink only ever adds new files there (`addSinkFile`) and never writes over or deletes anything in a harness folder (`server/test/harness-folders-untouched.test.ts`, `server/test/harness-folder-fence.test.ts`).
- **Phone-only UI belongs to Codex** on its own `phone*` branches. Don't build phone/PWA features; shared code may change, but check the phone still works (see Testing).
- **No per-Panel special cases** in layout code: every Panel in every Container behaves the same. Don't fake results, skip tests or weaken a test to get green.
- Don't invent features. If the spec is unclear, ask the owner; until they answer, pick the reading closest to the docs and say so.
- An **audit is read-only**: findings go in a report, fixes come after the owner picks them.

## Code map

Where things live. `docs/WORK/SPILLAGE-PLAN.md` is the cleanup plan that moves code toward this map, step by step.

- `shared/src/`: code both server and screen use. `layout/` is the saved layout record and the edits on it, one file per job: `types.ts` (ids and the record's shape), `panels.ts` (`PANEL_REGISTRY`: every Panel and how it behaves), `migrate.ts` (new, check, repair, migrate, reset), `queries.ts`, `edits.ts`, `invariants.ts`; `layout.ts` only gathers their public names. `types.ts` is the messages between server and screen and the harness list.
- `server/src/`: the server. `workspace/` is Sink's side of the workspace service (calls with time limits, every answer checked, live connections that reconnect, the service Sink starts itself or, in its own box, connects to). `two-boxes.ts` is what Core needs to run beside a Workspace box (`docs/WORK/M4-PLAN.md`). `connectors/` is the **harness code**: one connector per harness (Pi, Claude Code, Codex, dsh, ACP), the only place for harness differences. A big connector is a file that only puts together its folder (`pi/`, `claude/`, `codex/`): the parts share one object (`runtime.ts`), and `connector.ts` is what the rest of Sink calls. `session-manager.ts` runs sessions and turns (the class lists what it does; the work is in `sessions/`), `routes.ts` lists every group of web addresses in the order they are checked, and `routes/` holds one file per group (`context.ts` is what they share), `store.ts` is what Sink saves. Terminal, Run/Test (`process-runner.ts`), Git, files, uploads, Preview each have their own file.
- `web/src/`: the screen (React). `components/layout/` is the layout (Dockview through `dockview/DockGrid.tsx`, sections, Containers, Floatings, Edit Layout); `components/` the Panels and Settings (`settings/` one file per section, more to come); `state/` the screen state (`store.tsx`) and server calls (`api.ts`); `lib/` small helpers.
- `workspace/src/`: the workspace service (plan `SINK-ARCHITECTURE.md`, section 5): the small program in the Workspace box that Core asks for files, programs and ports there. Its language is `shared/src/workspace-protocol.ts`.
- `Dockerfile` (targets `core`, `workspace` and the optional `https`), `docker/` (each box's start script and settings files) and `compose.playground.yaml`: the two boxes Sink runs in on a server, and the optional one for an `https://` address.

### Fences (checked by `server/test/boundaries.test.ts`, part of `npm test`)

1. Only the harness code (`server/src/connectors/`, later `shared/src/harnesses.ts`) compares against a harness name. Elsewhere, ask what a harness can do (its capabilities), not which one it is.
2. Layout code never asks for one Panel by name. How a Panel behaves comes from `PANEL_REGISTRY`.
3. The shared layout record holds only its own size limits (used when a saved layout is checked); screen-only pixel rules belong to the screen's layout code.
4. Only `server/src/agents/` (every program an agent can change or that runs agent code), `server/src/sink-tools.ts` (Sink's own helpers), `server/src/internet-gateway.ts` (Squid, the agents' way to the internet) and `workspace/src/programs/` (the workspace service's) start programs.
5. No source file over 1,500 lines; the listed big files may only shrink.
6. Core touches the Workspace's files (projects, worktrees, harness folders and settings, the agents' home) only through the workspace service (`server/src/workspace/`). Every other server file that uses `node:fs` is listed with the Sink-side thing it touches, and none hands a Workspace path to a file function.

Today's breaks are in the test's known lists. Don't add to them: put the code where it belongs. When you fix one, lower its entry (the test tells you to).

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

## Before handing over

The owner expects you to test your own work first, not to be your tester:

1. Unit tests and the browser tests near your change, plus the Panel matrix for any layout or Panel change.
2. Repeat cycles: enter/exit/re-enter Edit Layout, Save, reload, Reset; check sizes and positions stay the same, not only "nothing cut off".
3. A real browser click-through of what changed, with screenshots.
4. A short report: what you tested, what passed, what failed, what you couldn't test.
