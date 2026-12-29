# Handover: what the repo did not yet say (2026-12-20)

Written so a lead agent who was away can pick up without the backup lead's private notes. Everything here comes from the owner in conversation, or from the backup lead's own notes. **Where this file disagrees with `docs/NEW DOCS/`, the docs win.** Read `SINK-STATUS.md` and `AGENTS.md` first; this file adds what they lack.

**Data-loss PRs (2026-12-20):** PRs 290 (queue), 291 (harness folders plus Pi rules file editable in Settings), 292 (limits) and 293 (login) are **merged**, with CI green on ARM and Intel/AMD. 1,183 tests passed (2 known root failures); no test was deleted or weakened. Their own attack review fixed two more problems (a crash mid-Steer could lose the message; "Checking which account…" could stick after Log in). Not tested: live chats on real accounts. **Next: GPT checks M3 once, then M4.** **Update 2026-12-21: development is paused and M4 waits until the local-model recovery is done (`SINK-STATUS.md`, `docs/WORK/local-models/`).** **Update 2026-12-22: the recovery is done, M3 is closed, M4 is being built.** **Update 2026-12-23: M4 is done and live on the VPS.**

## 1. Where things stand

| Milestone | State |
|---|---|
| M0 HTTPS | done |
| M1 workspace service | done |
| M2 move Sink onto the workspace service | done. Closed on 2026-12-18 by the owner's closing bar (below); Stop was then rebuilt with control groups (PR 255, 2026-12-19) |
| M3 model gateway, keys out of harnesses | **done. Closed by the owner on 2026-12-22**, after GPT's last check (`REVIEW-M3-FINAL.md`) and with its fixes merged (PRs 305 and 306). The owner's VPS test passed (model switching works, the Haiku role sends subagents to a local Qwen). Real Claude subscription on the owner's Mac was never tested |
| M4 two boxes plus network wall (Workspace box, Core box) | **done. Live on the owner's VPS since 2026-12-23**; every check of the move worked: `docs/WORK/M4-PLAN.md` |
| Any agent asks any agent | being built, in four parts (`docs/WORK/ASK-ANY-AGENT-PLAN.md`) |
| M5 system packages, M6 docs plus a real-account test | later, in this order, after agents asking agents: `SINK-ARCHITECTURE.md`, sections 7.4 and 9c |

**M2 closing bar (owner, 2026-12-18):** M2 closes when there are no lost edits and no program is left running. False warnings, Mac quirks and an immediately-exiting launcher go on the Parked list; the M4 container is the real fix. Do not reopen M2 for narrower cases.

**M3 closing bar (owner, 2026-12-20):** after the four data-loss PRs, M3 is done. Park minor edges. **No more redesign rounds.**

**M3 requirements from the owner:**
- ONE Claude Code role mapping (Opus, Sonnet, Haiku, helper). Each role can pick any model from any provider (for example Opus = Claude, Sonnet = GPT, Haiku = Qwen).
- The Claude Code subscription login and all its normal functions must keep working. Never modify or patch a harness program; keep them stock.
- The gateway receives the Claude login token and forwards it unchanged. Sink's per-session pass goes in `ANTHROPIC_CUSTOM_HEADERS`, never in `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` (those override the login).
- The owner has subscriptions only, no API keys. So translating Claude Code's format to OpenAI's was dropped from M3 (local inference servers speak both formats; translation only matters for cloud providers).
- Any harness can be the boss and hand work to any other harness on its own subscription. This is a core need, not a hobby feature. Plan: `ASK-ANY-AGENT-PLAN.md`. Fact: `codex mcp-server` was removed by OpenAI; the planned route is Codex's app-server, which Sink already speaks.

## 2. The owner and how to work with them

Goals: Sink is the one familiar, safe, self-contained place for all harnesses and subscriptions, and stays flexible, not tied to one use. It should end: too many windows, commands and configs; losing track of which chat, project or terminal is where; different key combinations per harness; per-harness config quirks; junk and one-off scripts on the computer. It is used from phones, tablets and computers, so remote and phone use matter. It is open source and self-hosted. Security: standard designs and plain explanations. Sink's aim is fewer clicks, not more.

Working rules (the owner's words, summarised):
1. **Numbered merge order.** Always list PRs as a numbered list in the order to merge, merge steps first, one complete list, only ready PRs. Say where other agents' open PRs fit and whether they conflict. The owner merges; agents never merge.
2. **Parallel PRs must not conflict.** Put each PR's `SINK-STATUS.md` and `DECISIONS.md` additions at different spots. Check this before reporting.
3. **No bandaids.** A recurring bug means the approach was wrong: find the root cause and the bug class, ask "was the design wrong?", and replace instead of layering guards. Fix the whole class, not the example. No "choices for later"; do the full proper fix. Many GPT reviews are fine; rushed patch-on-patch replies are the problem.
4. **Never silently swap an approved approach.** Twice this cost the owner a lot (Stop: the "simpler fix" PR 248 instead of control groups; limits: per sign-in swapped for per chat). If something cannot be done as approved, stop and ask first. Label any workaround plainly. Pushing back is always welcome, but openly, in the chat with the owner (2026-12-27): "Please do not discuss one with me then do other".
5. **Hostile self-review before reporting.** Try to break your own fix the way GPT would: neighbouring cases, the bug class, timer paths (a "refusal after its own reset" fix once caused a 0 ms busy loop). GPT should confirm, not discover. Also review Claude's and Codex's PRs line by line for out-of-order or missed events, error handling, stale state and Undo or import, besides running tests.
6. **Never delete or weaken a test, and never remove code outside the scope.** Every PR lists each removed or changed test and function. Diff the test list against master before reporting. Every thread lists any removed or changed behaviour (especially local-model features) before building and checks before and after that nothing was dropped.
7. **Local models are a priority.** Login or limit logic must never block local models or other providers. Local-model features were once dropped silently over several days; that must not happen again.
8. **Questions are often curiosity, not steering.** Explain without changing work or messaging threads. If unsure, ask "want me to act on this?"
9. **Plain English**, short, no jargon names, no misused analogies, one recommendation, say plainly how big a suggestion is (small, medium, big; number of PRs) and whether it changes direction. One thing at a time. Big ideas go on the "After public" list.
10. **Keep work moving**: queue enough work that does not need the owner (prep, tests, throwaway draft branches) so nights are not wasted. Keep it tidy: resolve threads when done to save tokens.
11. **Check the repo before answering design questions**, not notes alone. Before a step, check the Parked list for items touching the same code and do them in that step.
12. Prefer industry standards; say which option is standard and which is custom. Choose for quality, not cost. Never run `npx prettier`; only `npm run format`.
13. Prompts for Codex or GPT: always the whole prompt, never add-ons, with the Terminal branch-setup commands (git status, switch master, pull, new branch) before it. Threads must not reply to merge, CI or GitHub events (waking an idle thread with an expired cache is costly).
14. **Never tell the owner to copy or paste compose files.** Their Dockhand stack is git-connected: they press Update after the green tick.

## 3. Review workflow

- **Claude reviews Codex's bug fixes.** **Codex/GPT reviews milestones and checkpoints** (`SINK-STATUS.md`, "Outside review checkpoints"). Codex also does bug finding and phone work.
- A checkpoint closes only after a GPT re-check and the owner's OK. Use a fresh GPT chat per review; the report lands in `docs/WORK/REVIEW-*.md` as a draft PR. Verify every outside finding with a failing test first (repro scripts kept with the GPT rounds).
- After each GPT report: sort findings by root cause into causes, propose the fewest PRs, get the owner's OK, build, reproduce every original finding on master and show it passes on the result, then write the next GPT prompt.
- The local reviewer "qwen38-flash-next" is good (verify test-first); plain local Qwen rubber-stamps, use it only for explaining.

**History of the rounds.**
- M2: six GPT rounds (PRs 229, 237, 244, 249, 251, then the Mac recheck). Findings: competing saves, programs outliving shutdown, big images crashing the Workspace, lock turns per folder, Stop silent on a list failure. The macOS shows no process environment, so env marks cannot work on a Mac (Mac = best effort; Linux standard = control groups). Closed by the bar in section 1.
- Stop and M3 review (PR 261 and four re-checks, 268, 273, 282, 287): 17, 7, 10, 9, then 10 findings. Cause each time: guards layered on risky designs (Sink writing near other people's files, Sink keeping its own copy of Claude's limits, queue copying text before awaits, a login updated in several awaited steps). Lesson: ask of any data-loss finding, "can Sink ever remove something it didn't write?", and never decide ownership by how a file looks (names, fingerprints).
- Lesson from Codex PR 225: a load-test-only review missed edge cases that a diff read found; hence rule 5.
- PR 228 (Codex, live-chat self-repair) was held once: a finished server turn must replace a still-running browser copy despite a lower number.

## 4. The data-loss redesign (plan approved 2026-12-20, being built)

Full plan: `/mnt/project-files/reviews/plan-stop-data-loss.md` (project files; the text is summarised here). Four PRs, one per letter, merge order A, B, C, D:

- **A. Queue: one copy, one claim.** A queued message exists once. Sending only names which message; one single save takes it out of the queue and starts the turn with the text at that instant. Deleted means nothing is sent; already taken means never sent twice; an edit afterwards gets "already sent".
- **B. Sink writes nothing in any harness folder.** Pi providers, Codex model list and dsh providers go in one Sink-only folder in the Workspace, each file created new in one step, never overwritten or deleted. Passing Pi's list as environment text was rejected (about 128 KB cap per variable). Fence test checks the real result: start every harness, compare every file in the harness folders before and after.
- **C. Limits: try and see, per chat.** Delete Sink's copy of Claude's limits. A refusal pauses that chat's queue until the reset time in the refusal (saved with the chat). No reset time: wait for Send or Steer. Send and Steer always try at once. The Usage Panel still shows limits but holds nothing back. This replaces the earlier "limits per sign-in" plan.
- **D. Login in one step.** A successful sign-in or sign-out does everything at once: new login number, card "checking…", old programs retired, Usage empty. Every hand-over of a message checks the login at that instant.

**Owner's conditions (approved 2026-12-20, 16:30 and 16:32 UTC):**
- 4 separate PRs. No feature loss beyond the two named trade-offs (other chats on the same account do not wait together; "Claude says allowed" no longer releases a queue early).
- **Pi permissions (final):** exactly two choices, "Allow everything" and "Follow Pi's rules". Pi's own file (`<agentDir>/extensions/pi-kit-permissions.json`) is the single source; Sink lets the owner open and edit it. If missing, create it once with Ask. If invalid or unreadable, explain and block the start in that mode. Old chats that would become looser: ask the owner once to choose. No restriction by model, provider, subscription or local model. Fact: `@pi-kit/permissions` 0.5.0 reads only that file (plus project `.pi/`) and its built-in default mode is "allow"; there is no flag or environment variable.
- **Limits** are remembered per chat plus model plus provider plus account. Switching to an unaffected model releases the queue at once. Login or limits never block local models or other providers. Do not assume account-wide limits.
- Tests: a focused test for every open failure only (not all 40 historical ones, but the repro scripts exist). Check real chats with Pi, Codex, Claude Code and dsh, including local models and switching both ways. Full tests, Docker, desktop and phone browser.
- Earlier approved rule (round 3): never knowingly write into someone else's folder, even to add; if Sink's folder is replaced by a link or another folder, make a fresh one.
- Old leftover files from earlier Sink versions are kept; no cleanup wizard, no auto cleanup (cleanup button is parked).

## 5. Decisions and their reasons (beyond DECISIONS.md)

- **Gateway (M3):** a separate listener in Core; each session gets a pass instead of keys; it maps a model name to provider plus model. Plan: `M3-PLAN.md`. Translation between formats is dropped.
- **Stop with control groups (PR 255):** each program lives in its own Linux cgroup v2 and Stop is `cgroup.kill`. The compose file's agents' box (`workspace`) needs `cgroup: private` and `security_opt: writable-cgroups=true` (Docker 29+). The image sets `SINK_WORKSPACE_CONTAINMENT=required`, so it refuses to start without cgroups. CI runs unit tests in a Docker box with cgroups (`.github/ci/in-cgroup-box.sh`); runners need Docker 29+. Mac has no cgroups and falls back to process groups. In M4, `workspace/start.sh` (root) creates the group and hands it to the agent user. Design doc: `STOPPING-PROGRAMS.md`.
- **Usage per subscription, not per harness:** one card per subscription or key. Sources: Claude sign-in (5-hour, weekly and per-model bars via Claude Code; a second Claude account needs "Harness accounts", parked); ChatGPT via Codex (`account/rateLimits/read`); OpenCode Go (its own usage endpoint with the key, a brand-name exception the owner approved); Gemini subscription (no official way to ask); local Qwen (tokens only). Tokens per card: today and last 7 days. **Passive updates only,** plus one free `/usage`-style lookup when the panel opens or Refresh is pressed, never on a timer, never starting a chat; say "no chat open" otherwise.
- **Harness folders:** Sink only ever adds new files in them (`addSinkFile`), and a harness's own settings file is never rewritten. Sink owns only what it can prove it made.
- **Walls:** the agents-versus-Sink walls are by design (agents get sudo inside the M4 box); walls are between Sink and agents, not between harnesses. Any agent must be able to set up other harnesses.
- **Dropped by the owner (2026-12-16):** home-network wall, LiteLLM context probing, LiteLLM name filter, key-address prompt. "Model machines" are kept (to be renamed Servers).
- **M5 idea (talk only):** an OpenHands-style setup script in Settings that runs at every start, between the package list and the own image. System packages: Settings, "System packages" plus a root helper (`sink-install name` leading to an Allow card).

## 6. CI runners and deploys

- Checks and Docker image run on **ARM and X64** (matrix; PR 227). Publishing joins the arm64 and amd64 halves (`build-<sha>-<arch>` tags) on master only. Details in `docs/CI-RUNNER.md`.
- **Going public (2026-12-29):** the checks moved to GitHub's own machines (`docs/CI-RUNNER.md`); the owner's two runners are removed ([`PUBLIC-MOVE.md`](PUBLIC-MOVE.md)).
- Deploy: the VPS Docker is 29.10.1; the owner updates through Dockhand after a green tick (`docs/DEPLOY.md`).
- Known flaky or unrelated tests: `group2-rules` SINK-13/14 (fails on plain master); `step3-dsh` "adds and removes just one project row" (once failed on ARM, passed 6 of 6 locally); `workspace-client.test.ts` "cut connection" was a race (fixed); `web/test/plan-limits-browser.mjs` fails 3 Usage checks on master (predates the per-subscription panel; left for Usage work). Tests run as root in the cloud container: 2 known failures.
- Local cgroup trick in a root cloud container: `unshare -m`, `umount -R /sys/fs/cgroup`, mount a fresh cgroup2, then run `.github/ci/in-cgroup-box.sh 0 0 <command>`. Empty leftover test groups need `rmdir` via a cgroup2 mount.
- Usage hooks to keep green: `token-usage`, `usage-sources`, `codex-plan-limits` tests and `web/test/usage-tokens-browser.mjs`, `usage-sources-browser.mjs` (with `SINK_DATA_DIR=<fake folder>/data`).

## 7. Parked and queued ideas

- To do: cap the buildx cache size (the VPS cache once grew to 69 GB). The effort slider is missing from the model and effort picker (find the cause). The walk through Sink to cut clicks: `M6-PLAN.md`, "After M6, before public".
- Auto-reload when a browser misses an update.
- Cleanup button for old harness files; second Claude account ("Harness accounts"); Gemini limits; Agents-may-use switch; tokens per day; Claude-only fields to a non-Claude role; an x64 runner for the public repo.
- After public: typing-cursor fun phrases, coordinator and worker sessions, a native iPhone app, agents playtesting through computer use. Also agent-calls-agent beyond the plan.
- Open owner checks: M3 with a real Claude subscription on the Mac; real-account check of Usage numbers (utilisation units were read from Claude Code 2.1.353 code, not proven on a real account).
- Open items: [`OLD-ISSUES.md`](OLD-ISSUES.md).

## 8. Practical facts

- Test Sink on the owner's Mac usually runs on its own port; the VPS Sink holds only test data. The owner does not use Sink for daily work yet.
- In a cloud container: Linux with root; `mount --bind` works for aliasing tests; run read-only tests as a normal user (root bypasses permissions).
- Use the `.nvmrc` Node version; `npm run format` (never a global Prettier); `npm run lint`; every PR fills in `.github/pull_request_template.md`.
- A GPT prompt for each re-check lives in the project files (`reviews/gpt-recheck*-prompt-stop-m3.md`); the next prompt after the four PRs lands is a fifth re-check.
