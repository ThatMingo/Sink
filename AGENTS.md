# Sink: start here (for AI agents)

Sink is a web app for running coding agents ("harnesses": Claude Code, Codex, Pi, dsh, ACP agents) through one interface, on a computer and on a phone. It is TypeScript in npm workspaces: `shared/`, `server/`, `web/` (React + Vite) and `workspace/`. It runs in Docker, on ARM and on Intel/AMD.

`CLAUDE.md` only imports this file, so Claude Code and Codex read the same rules. Edit this file, not that one. Keep it short: only what an agent would get wrong without being told. Everything else gets a page of its own.

## Read what your task needs

- [`SINK-STATUS.md`](SINK-STATUS.md): where things stand, what's next, and the "Parked for later" list. **Read it first, and look in that list for things that touch your task.**
- `docs/NEW DOCS/`: **the spec. It wins over everything else**, including code, tests, other docs and design files. Read the pages of the part you work on. `FEATURES.md` is the checklist of every feature, `TERMS.md` the vocabulary.
- [`SINK-WEB.md`](SINK-WEB.md): what changes because Sink is a web app on a server. The spec wins where they disagree.
- [`DECISIONS.md`](DECISIONS.md): why things are built the way they are. Search it for your topic before you change something. Decisions there are not automatically approved by the owner.
- [`docs/agents/CODE-MAP.md`](docs/agents/CODE-MAP.md): where the code lives, and the fences between its parts.
- [`docs/agents/BUILD-AND-TEST.md`](docs/agents/BUILD-AND-TEST.md): build, run the fake Sink, browser tests.
- [`docs/agents/WORKING-WITH-THE-OWNER.md`](docs/agents/WORKING-WITH-THE-OWNER.md): **read it when you talk with the owner or plan work.**
- [`PHONE-PLAN.md`](PHONE-PLAN.md) for the phone, `LAYOUT-DOCKVIEW.md` for the layout.

`Sink-design/` shows the look only. Its lists and sample data are examples, never the spec. `docs/WORK/` (plans, reviews, notes) and `docs/history/` (finished and replaced) are useful leads, not facts and not rules.

## What must never get lost

- **Local models are a core feature.** Preserve model discovery, thinking controls, context and output limits, compaction, tools, subagents, streaming, model switching, and working without cloud accounts or subscriptions. A login or a limit of a cloud service must never block them.
- **Existing functionality stays,** also in migrations and refactoring. Changing how something works inside must preserve what the user can do. Don't remove anything unrelated to your task. Removing or reducing something needs the owner's yes.
- **An update must not lose what people set up.** If something must be redone by hand, the owner decides first, and the release notes say so.
- **Never delete, skip or weaken a test to make a change pass,** and don't fake results. A test may be replaced by equal or stronger coverage; less coverage needs the owner's yes.

## Rules for the work

- **A question from the owner is a question, not an instruction.** Answer it, and change nothing unless the owner then clearly asks for the change.
- **A new feature needs a plan and the owner's yes.** Don't invent features. If the spec is unclear, ask; until there is an answer, pick the reading closest to the docs and say so.
- **Build what was agreed.** Push back whenever you see a reason, but openly, in the chat with the owner. If the work shows that something agreed doesn't fit, stop and ask.
- **Fix the real cause, and finish the fix.** If a part should wait, ask the owner first, then put it on the for-later list.
- **Search online before you plan or build on an outside tool** (a harness, a server program, a library): official docs, changelog, newest release. Never rely on memory or on an older plan in this repo. Write down what you checked, with the version and the date.
- **No new packages** (npm or system) without the owner's yes. Name the package and its license, and say why existing code can't do it.
- **An audit is read-only:** findings go in a report, fixes come after the owner picks them.

## Rules for the product

- **Sink routes requests but does not change their content.** It decides where a request goes (which Provider, model, key) and passes the rest through unchanged: thinking, effort, tools, images. Anything else needs the owner's yes first. Harness programs stay as their makers ship them, and Sink adds no prompts of its own (`SINK-WEB.md`, section 3).
- **Sink never changes or deletes a file it didn't make.** It only adds files of its own, in its own place (`getSinkGeneratedDir`, `addSinkFile`), and points the harness at them. What merely looks like Sink's is not proof. It deletes only its own old, unused lists of Codex's models. Two exceptions: Pi's rules file, which Sink makes when there is none and saves only when the owner presses Save, and a chat someone imports or forks, added as a new file among the harness's chats. Why: `DECISIONS.md`, "In a harness folder Sink only adds files".
- **Every Panel in every Container behaves the same:** no special cases for one Panel in layout code.

## Branches and pull requests

- **Never work on `master`.** Check `git status` first. Make a branch from the newest `master`, one area per branch, and open a small pull request into `master`. The owner merges.
- **Two agents never work in the same folder at the same time.**
- **Everything here is public for ever:** commits, branches, pull requests, issues. No secrets or keys, home addresses, names of private machines, personal paths, or details about the owner's life. Never push from a copy made before the move of 2026-12-29: `git merge-base HEAD origin/master` must print a commit.
- **If a pull request waits for another one, bring in `master`, not the other branch,** and test the merge the way GitHub does it (how: [`BUILD-AND-TEST.md`](docs/agents/BUILD-AND-TEST.md), "Pull requests that wait for each other").
- **Fill in the pull request form.** It always says: what changes for local models, what functionality was removed or reduced, and which tests were removed or weakened, why, and what replaces them.
- **Watch your pull request until it's green, and fix it if it's red.** Tell the owner once, when everything is ready to merge. Don't write anything after a merge unless something broke.
- **The checks run only on GitHub's own machines** (`docs/CI-RUNNER.md`, "Safety"). Never connect someone's own computer, and never use `pull_request_target`.
- **Format only with `npm run format`,** never `npx prettier` or an editor's own formatter. `npm run lint` must pass; turn a rule off for one line only when the code is right, with the reason on that line. Changing the settings of either needs the owner's yes.

## Notes that go with a change

- **All project knowledge lives in the repo docs,** never in private notes or an agent's memory: other agents must be able to read it. Private details are the exception: they don't belong here at all.
- **Finished work:** a few lines at the top of this month's file in `docs/history/` (what changed, and the pull request). The full report stays in the pull request. **`SINK-STATUS.md`** changes only when where we stand, what's next or a list changes, for example when something is parked or done.
- **`DECISIONS.md`** when you made a choice, in a line or two: what and why. A decision you replace moves to `docs/history/REPLACED-DECISIONS.md` with what replaced it.
- **The spec** in `docs/NEW DOCS/` changes only with the owner's yes, and then in the same branch.
- **What users see changed?** Then its help page in `docs/help/` changes too, in short plain sentences, and the pull request adds a note for the next version in `changes/` (its `README.md` says how), never in `CHANGELOG.md` itself.

## Before handing over

Test your own work; the owner is not your tester.

1. **Test what you changed:** the unit tests, and the browser tests near your change.
2. **Only when the screen changed:** click through it in a real browser, with screenshots, and check that the phone still works.
3. **Only when the layout or a Panel changed:** the Panel matrix, and repeat cycles (Edit Layout, Save, reload, Reset): sizes and positions must stay the same.
4. **Say what you tested, what passed, what failed, and what you couldn't test.** How: [`BUILD-AND-TEST.md`](docs/agents/BUILD-AND-TEST.md).
