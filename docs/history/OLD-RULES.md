# Old rules, as they were written

**Nothing here counts any more.** The rules that count are in [`AGENTS.md`](../../AGENTS.md) and [`WORKING-WITH-THE-OWNER.md`](../agents/WORKING-WITH-THE-OWNER.md). This is the old wording, kept word for word because some of the reasons and examples in it are good to know. On 2026-12-30 the owner went through all rules, because passing remarks and single events had become rules by accident.

## What changed on 2026-12-30

| Old rule | Now |
|---|---|
| Phone screens belong to Codex | Gone. Anyone builds what the owner asks for |
| Work in your own clone, never in the owner's folder; Codex works in it | Two agents never work in the same folder at the same time |
| No "choices for later", always the full fix | Finish the fix. The owner decides whether a part waits |
| New features wait until Sink is public | A new feature needs a plan and the owner's yes |
| No code to make an update easier, the owner enters things again (`DECISIONS.md`, 2026-12-10) | An update must not lose what people set up |
| A checkpoint closes only after GPT's re-check | The same, only for big or risky steps, by a model from another company |
| Keep work moving, so nights are not wasted | Finish a step that has a yes, stop at an important decision |
| Threads must not reply to merge, CI or GitHub events | Watch your pull request, tell the owner once when all is ready |
| Every change gets the layout checks and screenshots | The checks fit the change |
| "No more redesign rounds" (M3), and other stops of a finished job | Over |
| Read all of the status page, spec and decisions first | Read what your task needs |

## `AGENTS.md`: rules and reading order

#### Priority rules (read before you change anything)

Local models are a core feature. Preserve their functionality, including model discovery, thinking controls, context and output limits, compaction, tools, subagents, streaming, model switching and operation without cloud accounts or subscriptions. Removing or reducing existing functionality requires explicit owner approval.

Preserve existing functionality during migrations and refactoring. Changing how something works internally must preserve what the user can do. Do not remove unrelated functionality as part of another task.

Protect test coverage. Never delete, skip or weaken a test to make a change pass. Tests may be replaced when equivalent or stronger coverage is provided. Any actual reduction in coverage requires explicit owner approval.

Every pull request must disclose:

- Changes affecting local models, if any.
- Existing functionality removed or reduced, if any.
- Tests removed or weakened, why, and what replaces their coverage, if anything.

#### Owner rules (2026-12-21)

- **All project knowledge lives in the repo docs**, never in private notes or an agent's memory. Rules, decisions, plans and progress go into `SINK-STATUS.md`, `DECISIONS.md`, `docs/NEW DOCS/` or `docs/WORK/`. Other Claude, GPT and Gemini sessions work on Sink and must be able to read everything.
- **A question from the owner is a question, not an instruction.** "Why X and not Y?" gets an answer. Change nothing unless the owner then clearly asks for the change.
- **Push back whenever you see a reason, but openly, in the chat with the owner** (owner, 2026-12-27: "you are always free to push back. But only here where we can openly discuss it. Please do not discuss one with me then do other"). What was agreed there is what gets built. If the work shows that something agreed doesn't fit, stop and ask first; never build something else and tell it afterwards.
- **The owner's words are goals, not absolute laws.** When two of the owner's goals clash, stop and say plainly what each choice costs, and let the owner choose.
- **Search online before you plan or build on an outside tool** (owner, 2026-12-22). Before planning or building anything that depends on a harness, a server program, a library or another outside tool, look up what its newest version can do: official docs, changelog, newest release. Never rely on memory or on an older plan in this repo. Write down what you checked, with the version and the date. Reason: nothing should be built in vain (a plan said Pi has no MCP, months after Pi got it).
- **Prompts for GPT or Codex are whole and start with the Terminal commands** (owner, 2026-12-24). The commands come first, in the same message, and are for the Sink folder the owner already uses with Codex: the owner opens Terminal in that folder by right click, so never make a new clone and never write a path to it. They check the branch (`git status`), fetch, and switch to a new branch at the right commit. Never an addition to an earlier prompt.
- **Sink routes requests but does not change their content.** Sink decides where a request goes (which Provider, which model, which key). It passes what is in the request through unchanged: thinking, effort, tools, images and the rest. Changing request content needs the owner's approval first.

#### The owner

The owner is not a programmer. Talk in plain words, short sentences, no jargon or code in explanations. Use the names from `docs/NEW DOCS/TERMS.md` (Panel, Tile, Container, Spacer, Module, Edit Layout…), never code names. Give one clear recommendation instead of a list of options. Say what you tested and what you didn't.

#### Read first, in this order

1. `SINK-STATUS.md`: where things stand, the plan, the "Parked for later" list. Read it before anything else.
2. `docs/NEW DOCS/`: **the spec. It wins over everything else**, including code, tests, other docs and design files. `FEATURES.md` is the checklist of every feature. `TERMS.md` is the vocabulary.
3. `SINK-WEB.md`: only what changes because Sink is a web app on a VPS. The docs win where it disagrees.
4. `DECISIONS.md`: why things were built the way they are. Decisions there are not automatically approved by the owner.
5. `PHONE-PLAN.md`: phone scope and steps (only if you touch anything phone-related).
6. `LAYOUT-DOCKVIEW.md`: how LAYOUT.md maps onto Dockview (only for layout work).

`Sink-design/` shows the look only. Its lists and sample data are examples, never the spec. `docs/WORK/` holds plans, reviews and working notes: useful leads, not facts.

#### Rules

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

#### Before handing over

The owner expects you to test your own work first, not to be your tester:

1. Unit tests and the browser tests near your change, plus the Panel matrix for any layout or Panel change.
2. Repeat cycles: enter/exit/re-enter Edit Layout, Save, reload, Reset; check sizes and positions stay the same, not only "nothing cut off".
3. A real browser click-through of what changed, with screenshots.
4. A short report: what you tested, what passed, what failed, what you couldn't test.

The code map and the build and test parts moved, unchanged, to [`docs/agents/`](../agents/).

## `docs/WORK/HANDOVER.md`: working rules and review workflow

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

- **Claude reviews Codex's bug fixes.** **Codex/GPT reviews milestones and checkpoints** (`SINK-STATUS.md`, "Outside review checkpoints"). Codex also does bug finding and phone work.
- A checkpoint closes only after a GPT re-check and the owner's OK. Use a fresh GPT chat per review; the report lands in `docs/WORK/REVIEW-*.md` as a draft PR. Verify every outside finding with a failing test first (repro scripts kept with the GPT rounds).
- After each GPT report: sort findings by root cause into causes, propose the fewest PRs, get the owner's OK, build, reproduce every original finding on master and show it passes on the result, then write the next GPT prompt.
- The local reviewer "qwen38-flash-next" is good (verify test-first); plain local Qwen rubber-stamps, use it only for explaining.

## `SINK-STATUS.md`: "How the owner wants to work"

- The owner isn't technical and doesn't read code; English isn't their first language. Explain in plain words, make technical calls yourself, ask when something is genuinely theirs to decide.
- Slow, one step at a time, short answers. Always full commands and full prompts, never "add this line".
- No shortcuts on the long-term setup: each tool's documented, standard way. No automatic features nobody asked for. Tools update to the latest version (no pinning).
- Official, credible tools; no "slop". Community extensions for Pi and dsh are fine.
- Keep junk off the machines; clean up after yourself.
- Nothing in front of harnesses: pure pass-through, no prompts or workflows added to them.
- Never ask for WireGuard keys. Keep keys out of docs.
- Builders: read the docs, not just the design files. Remove only what you're told to; ask before removing anything else.

From its top, replaced on 2026-12-30 by "a few lines in the history, the full report in the pull request":

> **Keep this file up to date:** every change to the work (built, fixed, decided, parked) updates this file in the same step, including the "Parked for later" list.

And the line the new `AGENTS.md` had for one day:

> - **`SINK-STATUS.md`** in the same branch (what changed, tests, what is parked), and **`DECISIONS.md`** when you made a choice. The spec in `docs/NEW DOCS/` changes only with the owner's yes, and then in the same branch.

And from its "After public" list: "New features or systems, not small behavior changes, wait until Sink is public (owner's rule). Each needs its own plan and the owner's OK first."

## `PHONE-PLAN.md`

#### Ground rules

- **Don't change the desktop.** The phone page lives in its own files (today `web/src/components/PhoneShell.tsx` and `web/src/lib/phone-layout.ts`). If a shared file must change, the desktop must look and work exactly as before. Say so in the PR.
- **New npm packages need the owner's OK first.** Ask before adding any.
- **Changes to `docs/NEW DOCS/` need the owner's OK first.**
- **One PR per step**, from its own branch into `master`. Another builder reviews each PR before the owner merges it.
- **Test at iPhone sizes** (for example iPhone 15 and iPhone 17 Pro, portrait and landscape, Light and Dark) and put screenshots in the PR.
- **Update `SINK-STATUS.md`** in the same PR as every change, including its "Parked for later" list.
- No secrets, keys or private addresses in the repo.
- The owner isn't technical: explain in plain, short words.
