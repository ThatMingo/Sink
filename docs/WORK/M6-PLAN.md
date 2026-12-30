# M6: ready for strangers

Status: **done. The owner closed M6 on 2026-12-27.** Steps 1 to 5 are in `master`. Step 6: both stranger tests are done; the second one found only wording, fixed on 2026-12-25. Step 7: the big test is done, also the day after, and its two failed points passed when tried again ([`BIG-TEST-PLAN.md`](BIG-TEST-PLAN.md), "Results"). Step 8: Review C is done and its findings are fixed; GPT checked the fixes again and found one that held only in part, repaired in pull request 406. What comes next is in "After M6, before public" below; nothing of it has started. The agreed design is `SINK-ARCHITECTURE.md`, sections 7.3, 7.6 and 9c. This file gives the order, the sizes, and what was looked up again.

**Goal:** someone who has never seen Sink installs it from the guide alone, connects their accounts, and knows what to do when something breaks.

**Size: medium to big.** About 9 to 11 small pull requests, plus fixes for what the two tests find. Mostly finishing and writing. It doesn't change what Sink is.

## The steps, in order

| | Step | Size | Pull requests | Needs the owner |
|---|---|---|---|---|
| 1 | Set up GitHub in a few clicks | small to medium | 2 | one click on GitHub first |
| 2 | Agents push and pull with your GitHub login | medium | 2 to 3 | a push to a test repository |
| 3 | Sink reads what a model can do | small to medium | 2 | no |
| 4 | The install guide, and the "keep it running" guide | medium | 2 to 3 | no |
| 5 | Help pages, for people and agents | small | 1 | read them |
| 6 | The stranger test | small | fixes only | start Codex on the Mac |
| 7 | The big test with real accounts | medium | fixes only | **yes, the most** |
| 8 | Review C by GPT, then the owner's OK | medium | fixes only | start the review, OK |

GitHub and models come first, so the guides describe the finished screens and nothing is written twice.

### 1. Set up GitHub in a few clicks

Today you copy an ID, a secret and an address by hand and redeploy. Then: **Set up GitHub** in Settings → General opens GitHub's form, already filled in. You click **Create GitHub App**, install it, and log in. No redeploy.

- Sink keeps the App's ID and secret in its own folder, which agents can't read. The private key GitHub sends along is thrown away at once.
- The three `SINK_GITHUB_…` settings stay as the manual way and win where they are set. The owner's own Sink goes on as it is.
- **Tried before anything is built:** whether GitHub's form accepts a plain `http://` address. GitHub's docs don't say. The owner opens a small test page and clicks once. If GitHub refuses, Sink can still open GitHub's normal form with most fields filled in ([its docs](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters)), and the ID and secret are pasted into Sink. That would be put to the owner first.

### 2. Agents push and pull with your GitHub login

The owner OK'd this on 2026-12-24 as the next GitHub step. The rules are in `GIT.md`, "GitHub": agents reach only the repositories you allowed, and never see the login. It uses the same code as step 1.

### 3. Sink reads what a model can do

Planned for before M6 ([`PROVIDER-ABILITIES.md`](PROVIDER-ABILITIES.md)). Some providers, such as OpenRouter, already say which models think and which see pictures. Sink then sets those ticks by itself. Your own tick always wins, and a provider that says nothing works as today. Local models keep everything they have.

One small fix goes along, because a stranger would meet it: right after a start Sink can say "No models yet. Add a provider" although it knows the models.

### 4. Two guides

**Installing** (a new page, `docs/INSTALL.md`):
- What you need, for a Mac, a Linux computer and a server. Docker must be 29 or newer.
- A name, a password, and one command. No Dockhand needed. `docs/DEPLOY.md` stays as the page for Dockhand.
- On a server: the setting that keeps agents away from the server itself (`SINK_HOST_ADDRESSES`).
- The first ten minutes in Sink: add a provider or log in, make a project, send a message.
- Opening Sink from outside with HTTPS, with one tried example. **Caddy** is used: a common, free program that gets the certificate by itself. It needs a domain of your own. A private network such as WireGuard or Tailscale stays the simple way without one.
- Plainly said: on a Mac without Docker, agents can read Sink's keys, so that way is only for trying Sink out.

**Keeping it running** (`docs/KEEP-RUNNING.md`; `docs/DEPLOY.md` is only for Dockhand since the stranger test):
- Already there: updating, going back, backups, what to do when a box doesn't start.
- New: what to do when an agent did something you didn't ask for (which logins to cancel, what to throw away), linked from Settings → Workspace. Also an agents' box of your own, SSH, and spending limits at your providers.
- `docs/NEW DOCS/` is checked against what M3 to M5 really built.

### 5. Help pages

As agreed on 2026-12-24: [`HELP-PAGES-PLAN.md`](HELP-PAGES-PLAN.md). You ask any agent "How do I add a provider in Sink?", and it reads the page and tells you where to click.

### 6. The stranger test

A fresh Codex chat on the owner's Mac, and a fresh agent on an empty Linux machine, get only the guide. They install Sink and write down every place where the guide left them guessing. That is fixed, and then it is tried again with a new chat. The owner gets the full prompt with the Terminal commands.

Until Sink is public, the images can only be downloaded with a GitHub token, so the test includes that one extra step.

### 7. The big test with real accounts

In detail, with what the owner needs and how long it takes: [`BIG-TEST-PLAN.md`](BIG-TEST-PLAN.md).

On a separate test Sink on the Mac, so nothing can happen to the owner's real one:
- Every harness: Claude Code, Codex, Pi, dsh, and one added agent. With the owner's own sign-ins, a provider key, and a local model.
- A sign-in that still works the next day.
- Preview, asking another agent, a system package, Restart Workspace, GitHub.
- An update, going back to the older version, forward again, and putting a backup back.

On the owner's real Sink on the VPS only the normal things: an update, a chat with each harness, and the phone. **This differs from the agreed design,** which wanted going back tried there too. The owner now uses that Sink, and GitHub already starts the real two boxes on the VPS's kind of processor at every pull request.

Codex does the clicking and checking. The owner does the sign-ins and keys. The owner gets one list, in order.

What already worked with real accounts and is only checked again: both subscriptions on the VPS (2026-12-23) and the whole GitHub login (2026-12-24).

### 8. Review C, then M6 is closed

GPT checks installing, the network wall and the safe defaults. M6 is closed when the findings are fixed, checked again, and the owner says OK.

## What the owner decides

1. **Is this plan OK, in this order?** Recommended: yes.
2. **Who plays the stranger?** Recommended: Codex and a fresh agent now, and a tester later, with the first real release. The usual way is a few real people before the public launch ("beta testers"), and that is the tester. Now a tester would need a token for the private images and would meet faults the agents find anyway.
3. **Ask Anthropic about the Log in button?** Recommended: yes, soon, because an answer can take time. See below. It doesn't hold up M6, only going public.

Not now: the license (needed before the public repository, step 14). Decided by the owner on 2026-12-27: Apache 2.0, added at the public cleanup after checking that it fits the code Sink uses.

### The Claude sign-in: a real question before going public

Checked in the code and in [Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance) on 2026-12-25. This is a reading of them, not legal advice.

- **Clearly fine:** you sign in to the unchanged Claude Code with your own plan, also where another platform hosts Claude Code (the rules page says both). Sink never changes Claude Code, and its images don't contain it: Settings → Harnesses installs it.
- **Not clear, Log in:** the same page says other developers may not offer a Claude login in their own app, or collect, store or pass on Claude logins. Sink's **Log in** starts Claude Code's own login, but you paste the one-time code into Sink. Sink doesn't save the login.
- **Not clear, mixed models:** when a Claude Code role uses another provider's model, the plan's requests pass through Sink unchanged on their way to Anthropic. The rules forbid passing requests through users' plans on their behalf. Anthropic's [gateway guide](https://code.claude.com/docs/en/llm-gateway) describes a plan login going through a gateway, but it is written for companies, and it says Anthropic doesn't support models other than Claude there.
- **What to do:** the owner asks Anthropic. The text was written on 2026-12-25 and asks about both points. It goes through [Claude's Help Center](https://support.claude.com/en/articles/9015913-how-to-get-support) ("Send us a message", then ask for a person): the rules page points to sales, but the [sales page](https://claude.com/contact-sales) says that team only handles big deals.
- **Decided by the owner (2026-12-27):** no answer came, so **Log in** and mixing plan and provider models stay as they are. If Anthropic objects, the owner complies. This replaces the earlier plan to move signing in to Sink's Terminal when no answer comes; that stays the way out if Anthropic says no.

**How other apps do it** (their docs and code, read on 2026-12-25):

| App | Claude sign-in |
|---|---|
| [T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md) | A button in the app starts Claude Code's own login, and the code is pasted into the app: almost the same as Sink |
| [Claude Code UI](https://github.com/siteboon/claudecodeui/pull/2062) | A button opens Claude Code's own login in a terminal window in the app |
| [Paseo](https://paseo.sh/docs/claude-code) | You sign in yourself in a terminal |
| [Coder](https://coder.com/docs/workspaces/workspace-access/claude-code-subscription) | You sign in yourself in a terminal |
| [OpenCode](https://opencode.ai/docs/claude-agent) (again since October 2026) | You sign in in a terminal, then it runs the real Claude Code |

- **Anthropic has acted against single apps:** OpenCode, when it used plans from its own program ([blocked in January 2026](https://venturebeat.com/technology/anthropic-cracks-down-on-unauthorized-claude-usage-by-third-party-harnesses), its Claude login [removed in March "per legal requests"](https://github.com/anomalyco/opencode/pull/18186)), and OpenClaw ([April](https://aitoolsreview.co.uk/insights/anthropic-blocks-openclaw-policy-shift), later relaxed). No case was found of an app being blocked that runs the real Claude Code.
- **What Anthropic's people said in public:** on 2026-04-03 Boris Cherny, who leads Claude Code, was [asked on X](https://x.com/EricBuess/status/2040207443636973927) whether plans can still be used for "personal local tools that use or wrap the Claude harness like Claude Code and Claude Code headless and Agent SDK". He [answered](https://x.com/bcherny/status/2040207998807908432) "Yep, working on improving clarity here to make it more explicit". It is a short answer on X, not a permission for Sink: it says nothing about a Log in button, a server, or mixed models. Both posts were read in search results; X can't be opened from here.
- **Only hearsay:** T3 Code's maker [says](https://x.com/theo/status/2040221237503561780) tools that wrap Claude Code "for local use" are allowed, and OpenCode's developer [says](https://github.com/anomalyco/opencode/pull/58782) Anthropic gave permission.

**The first answer (2026-12-25): only the help bot.** It would not pass the owner to a person. Its points, checked:

- **"Apps can't offer a Claude login":** the rule above, nothing new. It left out that signing in to the unmodified Claude Code is allowed.
- **"Running Claude Code in your product requires the Commercial Terms":** partly right for Sink. The rules page means products that preinstall or run Claude Code, such as hosted sandboxes; Sink does neither for its users. But Sink's server uses Anthropic's Claude Agent SDK, and [its page](https://code.claude.com/docs/en/agent-sdk/overview) puts that under the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms), also in products for others. Checked with the license (step 14, 2026-12-29): the SDK leaves the image, and Sink downloads it from npm when Claude Code is installed. Written on 2026-12-25: Sink's Core image contains that SDK (without the Claude Code program), and those terms forbid using the service "to build a competing product or service".
- **"Sign in with Claude":** no help. It tells an app who the user is; [its page](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude) says it "doesn't let your app use Claude on the user's behalf".

**Recommended on 2026-12-25, not chosen** (the owner's decision of 2026-12-27 is above): sign in to Claude Code in Sink's Terminal instead of with **Log in**, as Paseo does, and no mixing of models in a chat on a Claude plan. Such a chat can still ask an agent on another harness, which uses its own login or provider.
- **ChatGPT is clear:** OpenAI lets people use Plus and Pro in open-source tools, and names several ([its page](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)).

## After M6, before public

In this order, as in `docs/history/2026-12.md`, "The whole plan from here":

1. **A walk through Sink with the owner,** to cut clicks. The open GitHub issues are sorted first; two of them concern the iPhone app (a blank screen, and no way back after a download). Also on the list: the many loading circles for one wait (owner, 2026-12-26): Projects tab, project row, session row and chat.
   How it goes (changed by the owner on 2026-12-27; the first plan went area by area):
   - The owner keeps using Sink for normal work, on the computer and the phone, and reports what is odd, slow or takes too many clicks, in words or pictures, whenever it happens. No fixed areas.
   - What someone used to Sink no longer sees is covered by a stranger's look at a fresh Sink: done on 2026-12-27, [`STRANGER-LOOK.md`](STRANGER-LOOK.md). The owner picks what gets fixed.
   - Claude lists each finding with the size of its fix. Fixes are small pull requests. Big new ideas go on the "After public" list.
   - The walk has no fixed end and isn't a condition for going public (owner, 2026-12-29). "A few days in which nothing annoyed the owner", which stood here, was the agents' rule, not the owner's.
2. **The focused audits** (review D). Security was done on 2026-12-24 (PR 353), reliability on 2026-12-26, speed on 2026-12-27 ([`SPEED-CHECK.md`](SPEED-CHECK.md)), leftover code and old docs on 2026-12-29 ([`AUDIT-LEFTOVERS-2026-12-29.md`](AUDIT-LEFTOVERS-2026-12-29.md)).
3. **Public cleanup** (step 14): README, license, home addresses and private notes out, GitHub's own machines, a fresh public repository. The compose file then gets Docker's standard name, `compose.yaml`. Renaming it earlier would break the owner's Dockhand for nothing.
4. **Real releases** (step 15, OK'd on 2026-12-24, about 2 pull requests): version numbers, release notes, "a new version is available" with the update command and a **Copy** button.

## After public

Everything on the "After public" list stays there: several accounts per harness, pull requests in Sink, other machines, an iPhone app. A Windows guide was not in M6 either, because nobody had tried Sink there. A first person did on 2026-12-26 (see [`STRANGER-LOOK.md`](STRANGER-LOOK.md)), and since 2026-12-27 `docs/INSTALL.md` has the steps ("On Windows, first").

## What was looked up (2026-12-25)

- **Docker:** the newest Docker Desktop is 4.103.0 with Docker 29.10.2, so a new install on a Mac fits ([notes](https://docs.docker.com/desktop/release-notes/)).
- **GitHub's form** (manifest): works in three steps within one hour and gives the ID, the secret and a private key. It asks for a webhook address even when webhooks are off ([docs](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)).
- **Caddy** gets certificates by itself when the domain points to the server and ports 80 and 443 are open ([docs](https://caddyserver.com/docs/automatic-https)).
- **GitHub's own machines:** `ubuntu-24.04` and `ubuntu-24.04-arm` have Docker 28.0.4, too old for Sink. `ubuntu-26.04` (now also `ubuntu-latest`) and `ubuntu-26.04-arm` have 29.4.2 ([list](https://github.com/actions/runner-images)). `CI-RUNNER.md` named the old ARM one and is corrected.
- **Not tried yet:** GitHub's form with an `http://` address, a real Caddy in front of Sink, the guide on an empty machine.
