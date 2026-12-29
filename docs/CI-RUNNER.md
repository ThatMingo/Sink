# GitHub's checks

Every pull request is checked by itself, and every merge to `master` publishes the images. All of it runs on **GitHub's own machines**, which are free for a public repository. Nobody's own computer or server takes part. (From 2026-12-09 until Sink went public, the checks ran on two of the owner's own machines, because GitHub's cost money for a private repository.)

## The machines

- **ARM:** `ubuntu-26.04-arm`. **Intel/AMD:** `ubuntu-26.04`. Each builds and checks its own half natively, with no emulator.
- **The version is written out, not `ubuntu-latest`,** for the jobs that start Sink or its unit tests: they need Docker 29 or newer, as Sink itself does. The 26.04 machines have 29.4.2, the 24.04 ones only 28.0.4 ([GitHub's list](https://github.com/actions/runner-images), looked up on 2026-12-29).
- **Each job gets a fresh machine** that GitHub throws away afterwards. So nothing has to be cleaned up, and nothing is left over from the run before.

## What runs

- **Checks**: formatting, build, typecheck, lint and unit tests, on both kinds of machine. The unit tests run in a Docker container set up like Sink's own (each program in its own control group).
- **Browser tests**: opens Sink in a real browser and clicks through it. See "The browser tests" below.
- **Docker image**: builds Sink's two images and the small one for https, starts a test copy of the whole stack (`.github/ci/two-boxes.mjs`), uses it as a person would, and tries to break out of the agents' box as an agent and as root. On a merge to `master` each machine also pushes its half of the images, and a last short job publishes both halves under one name.
- **Newest agents**: every night. See below.
- **Notes only:** a pull request that changes only `.md` files gets **Checks**, but not **Docker image** and **Browser tests**: no note goes into the images. Only the help pages (`docs/help/`) do, so a change to one of those builds the images. A merge to `master` always runs both. So only **Checks** may be required before a merge (the rule for `master` on GitHub); requiring the others would make notes-only pull requests wait for ever.
- **Unit tests that hang** are stopped after 15 minutes, and the check is red.
- **A gray "!" means cancelled, not failed:** mostly, a newer push or merge replaced the run.
- **The test copy can also run on a computer with a real Sink** (`docs/DEPLOY.md`, "Running the images on your Mac"): it has its own name (`sinkcheck`), its own networks and volumes, and its own ports (3488 to 3490).

## Safety: strangers' pull requests

Anyone can open a pull request on a public repository, and the checks then run that person's code. So:

1. **It runs only on GitHub's throwaway machines.** A unit test (`server/test/deploy-files.test.ts`) fails if a job is ever given to someone's own computer. **Never connect an own machine ("self-hosted runner") to this repository:** a stranger's pull request could then run anything on it.
2. **It gets no passwords and may only read.** GitHub gives a pull request from a copy ("fork") no secrets, and none are stored here. No workflow uses `pull_request_target` or `workflow_run`, the kinds that run with the repository's own rights; the same test checks that.
3. **Images are published for `master` only,** never for a pull request.
4. **Nothing of a stranger's runs before the owner presses a button:** Sink on GitHub → **Settings** → **Actions** → **General** → **Require approval for all external contributors**. Before pressing **Approve workflows to run**, look at what the pull request changes, above all in `.github/`.

## The nightly check of the newest agents (since 2026-12-23)

Every night at 2:23 UTC (3:23 in winter and 4:23 in summer, Central European time) GitHub checks whether Sink still works with the newest Claude Code, Codex, Pi and dsh (also that Claude Code, Codex and Pi still show their model the tools to ask other agents). It takes a few minutes and uses no AI, no account and none of your usage.

- **All well:** you hear nothing.
- **A new version breaks Sink:** an issue appears on GitHub, such as "Codex 0.181.0 breaks Sink". Don't press Update for that agent yet, and ask an agent to fix the issue. It closes by itself when the newest version works again.
- **Don't want to hear about it?** Close the issue as "not planned". It stays quiet until a newer version breaks.
- **The run is red but there is no issue:** it was cut off, npm couldn't be reached, or Sink fails with the old version too. One red night means little; several in a row are worth asking about. GitHub may send you an email for a red run.
- **Run it now:** Sink on GitHub → **Actions** → **Newest agents** → **Run workflow**.

It can't see everything: real accounts, the phone and agents you added yourself are not checked. It never touches a real Sink: the machine is thrown away when it ends.

## The browser tests (since 2026-12-28)

GitHub opens Sink in real browsers and clicks through it as a person would, on the computer and on the phone: Chromium, and WebKit, the engine of Safari. The browsers come with Playwright (Apache 2.0 license, by Microsoft), in Playwright's own Docker image. Nothing of it goes into Sink. No AI and no account is used, and the box with the browsers has no internet.

- **On every pull request** (not one with only notes): the most important tests, a few minutes. A test that fails is tried once more; red means it failed twice.
- **Every night at 3:23 UTC:** all of them. All well: you hear nothing. Some fail: one issue appears on GitHub that names them. Ask an agent to fix it. It closes by itself when all pass again.
- **Don't want to hear about it?** Close the issue as "not planned". It stays quiet until another test fails.
- **Run all of them now:** Sink on GitHub → **Actions** → **Browser tests** → **Run workflow**.
- **A newer Playwright:** raise both version numbers in `.github/ci/browser-tests.Dockerfile` together (a unit test checks that they are the same).

Not covered: the Panel matrix and `layout-browser.js` (long, run by hand for layout work), a real iPhone, and real agents.
